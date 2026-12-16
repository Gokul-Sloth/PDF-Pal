import loadGhostscript from "./gs.js";

// Utility function to parse command arguments properly
function parseCommandArgs(commandStr) {
  const args = [];
  let current = '';
  let inQuotes = false;
  let quoteChar = '';
  
  for (let i = 0; i < commandStr.length; i++) {
    const char = commandStr[i];
    
    if ((char === '"' || char === "'") && !inQuotes) {
      inQuotes = true;
      quoteChar = char;
    } else if (char === quoteChar && inQuotes) {
      inQuotes = false;
      quoteChar = '';
    } else if (char === ' ' && !inQuotes) {
      if (current.trim()) {
        args.push(current.trim());
        current = '';
      }
    } else {
      current += char;
    }
  }
  
  if (current.trim()) {
    args.push(current.trim());
  }
  
  return args;
}

// Function to build advanced Ghostscript arguments
function buildAdvancedArgs(advancedSettings, baseArgs) {
  let args = [...baseArgs];
  
  if (!advancedSettings) {
    return args;
  }
  
  // Add compatibility level
  const compatIndex = args.findIndex(arg => arg.startsWith('-dCompatibilityLevel='));
  if (compatIndex >= 0) {
    args[compatIndex] = `-dCompatibilityLevel=${advancedSettings.compatibilityLevel}`;
  } else {
    args.splice(2, 0, `-dCompatibilityLevel=${advancedSettings.compatibilityLevel}`);
  }
  
  // Color image settings
  if (advancedSettings.colorImageSettings) {
    const colorSettings = advancedSettings.colorImageSettings;
    
    // Add downsample setting
    if (colorSettings.downsample !== undefined) {
      args.splice(-1, 0, `-dDownsampleColorImages=${colorSettings.downsample}`);
    }
    
    // Add resolution only if downsampling is enabled and resolution is specified
    if (colorSettings.downsample && colorSettings.resolution) {
      args.splice(-1, 0, `-dColorImageResolution=${colorSettings.resolution}`);
    }
  }
  
  return args;
}

// Utility function to validate arguments
function validateArgs(args) {
  if (!args || args.length === 0) {
    throw new Error('No arguments provided');
  }
  
  // Check for required Ghostscript parameters
  const hasDevice = args.some(arg => arg.startsWith('-sDEVICE='));
  const hasOutput = args.some(arg => arg.startsWith('-sOutputFile='));
  
  if (!hasDevice) {
    throw new Error('Missing -sDEVICE parameter in command');
  }
  
  if (!hasOutput) {
    throw new Error('Missing -sOutputFile parameter in command');
  }
  
  return true;
}

// Device and output arguments shared by every built-in operation
function buildBaseArgs({ pdfSetting, advancedSettings, showTerminalOutput, showProgressBar }) {
  const args = ["-sDEVICE=pdfwrite", "-dCompatibilityLevel=1.4"];

  if (pdfSetting) {
    args.push(`-dPDFSETTINGS=${pdfSetting}`);
  }

  args.push("-dNOPAUSE");

  // The progress bar and live output both need Ghostscript's page messages
  if (!showTerminalOutput && !showProgressBar) {
    args.push("-dQUIET");
  }

  args.push("-dBATCH");

  return buildAdvancedArgs(advancedSettings, args);
}

function buildPageRangeArgs(splitRange) {
  if (!splitRange || !splitRange.startPage || !splitRange.endPage) {
    throw new Error('Page range not specified for split operation');
  }

  const startPage = parseInt(splitRange.startPage, 10);
  const endPage = parseInt(splitRange.endPage, 10);

  if (isNaN(startPage) || isNaN(endPage) || startPage < 1 || endPage < startPage) {
    throw new Error('Invalid page range specified');
  }

  return [`-dFirstPage=${startPage}`, `-dLastPage=${endPage}`];
}

function buildArgs(dataStruct, inputNames) {
  const { operation, customCommand, splitRange } = dataStruct;

  if (customCommand && customCommand.trim()) {
    const args = parseCommandArgs(customCommand.trim());
    validateArgs(args);
    return args;
  }

  const args = operation === 'split'
    ? [...buildBaseArgs({ ...dataStruct, pdfSetting: null }), ...buildPageRangeArgs(splitRange)]
    : buildBaseArgs(dataStruct);

  return [...args, "-sOutputFile=output.pdf", ...inputNames];
}

async function readInput(url, index) {
  try {
    const response = await fetch(url);
    return new Uint8Array(await response.arrayBuffer());
  } catch (e) {
    throw new Error(`Failed to load input file ${index + 1}`);
  }
}

// Ghostscript finishes "successfully" with a blank or incomplete PDF when it cannot
// open an input, so the messages have to be checked as well as the exit code.
function findFailure(lines, exitCode) {
  if (lines.some(line => line.includes('requires a password'))) {
    return 'This PDF is password-protected. Remove the password and try again.';
  }
  if (lines.some(line => line.includes("Couldn't initialise file"))) {
    return 'This PDF is damaged or incomplete and could not be opened.';
  }
  if (exitCode !== 0) {
    const reason = lines.find(line => /error|unknown/i.test(line));
    return `Ghostscript could not process this file. ${reason ? reason.trim() : `Exit code ${exitCode}`}`;
  }
  return null;
}

// Run one Ghostscript job. Each job gets its own worker, so the module is never reused.
async function runGhostscript(dataStruct) {
  const { operation, files, psDataURL, showTerminalOutput, showProgressBar } = dataStruct;

  const isMerge = operation === 'merge';
  const inputs = await Promise.all((isMerge ? files : [psDataURL]).map(readInput));
  const inputNames = isMerge ? inputs.map((_, index) => `input${index}.pdf`) : ["input.pdf"];

  const args = buildArgs(dataStruct, inputNames);
  console.log('Ghostscript args:', args);

  // Ghostscript reports problems on either stream
  const lines = [];
  const handleOutput = (text) => {
    console.log('GS:', text);
    lines.push(text);
    if (showTerminalOutput || showProgressBar) {
      self.postMessage({ type: 'progress', data: text });
    }
  };

  const gs = await loadGhostscript({ print: handleOutput, printErr: handleOutput });
  inputs.forEach((bytes, index) => gs.FS.writeFile(inputNames[index], bytes));

  const failure = findFailure(lines, gs.callMain(args));
  if (failure) {
    throw new Error(failure);
  }

  let output;
  try {
    output = gs.FS.readFile("output.pdf");
  } catch (e) {
    throw new Error('Ghostscript did not create output.pdf');
  }

  const blob = new Blob([output], { type: "application/octet-stream" });
  return { pdfDataURL: self.URL.createObjectURL(blob), operation };
}

self.addEventListener('message', async ({ data }) => {
  if (data.target !== 'wasm') {
    return;
  }

  let result;
  try {
    result = await runGhostscript(data);
  } catch (error) {
    console.error('Ghostscript job failed:', error);
    result = { error: error.message || String(error) };
  }
  self.postMessage({ type: 'result', data: result });
});
