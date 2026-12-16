import { useState, useRef, useEffect, useCallback, lazy, Suspense } from "react";
import { useAutoAnimate } from "@formkit/auto-animate/react";
import { PDFDocument } from "pdf-lib";
import { _GSPS2PDF } from "./lib/worker-init.js";
import { convertPdfToImages } from "./lib/pdfjs-to-images.js";
import { isPDF, isFileTooLarge, uniqueFilenames } from "./utils/fileUtils.js";
import { handleError } from "./utils/errorHandler.js";
import { validatePageRange } from "./utils/pageRange.js";
import { moveItems } from "./utils/pageOrder.js";
import { useSortable } from "./hooks/useSortable.js";
import { useTheme } from "./hooks/useTheme.js";
import PdfQualitySettings from './components/PdfQualitySettings.jsx';
import SettingToggle from './components/SettingToggle.jsx';
import Dropzone, { DropOverlay } from './components/Dropzone.jsx';
import { Logo, SettingsIcon, ShieldIcon } from './components/Icons.jsx';
import JSZip from 'jszip';

// Organize is code-split so it does not grow the main bundle.
const OrganizePages = lazy(() =>
  import("./components/OrganizePages.jsx").catch((err) => {
    handleError(err, "Failed to load the Organize tool");
    return {
      default: () => (
        <div className="card mb-8 text-center text-secondary">
          The Organize tool could not be loaded. Check your connection and reload the page.
        </div>
      ),
    };
  })
);

const TABS = [
  { id: "compress", label: "Compress" },
  { id: "merge", label: "Merge" },
  { id: "split", label: "Split" },
  { id: "convert", label: "Convert" },
  { id: "organize", label: "Organize" },
];

const TAB_DESCRIPTIONS = {
  compress: "Reduce file size while maintaining quality.",
  merge: "Combine multiple PDFs into one file.",
  split: "Extract pages or split into separate files.",
  convert: "Convert PDFs to and from other formats.",
  organize: "Reorder, rotate, or remove pages.",
};

const formatFileSize = (bytes) => {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

function loadPDFData(response, filename) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("GET", response);
    xhr.responseType = "arraybuffer";
    xhr.onload = function () {
      window.URL.revokeObjectURL(response);
      if (xhr.status >= 200 && xhr.status < 300) {
        const blob = new Blob([xhr.response], { type: "application/pdf" });
        const pdfURL = window.URL.createObjectURL(blob);
        const size = xhr.response.byteLength;
        resolve({ pdfURL, size });
      } else {
        reject(new Error(`Failed to load PDF data: ${xhr.statusText}`));
      }
    };
    xhr.onerror = function () {
      window.URL.revokeObjectURL(response);
      reject(new Error("Network error while loading PDF data"));
    };
    xhr.send();
  });
}

function App() {
  const [animationParent] = useAutoAnimate();
  const [isDragOver, setIsDragOver] = useState(false);
  const [activeTab, setActiveTab] = useState("compress");
  const [convertType, setConvertType] = useState("pdfToImg"); // 'pdfToImg' or 'imgToPdf'
  const [convertFormat, setConvertFormat] = useState("png"); // 'png' or 'jpeg'
  const [state, setState] = useState("init");
  const [files, setFiles] = useState([]);
  const [downloadLinks, setDownloadLinks] = useState([]);
  const [pdfSetting, setPdfSetting] = useState("/ebook");
  const [customCommand, setCustomCommand] = useState("");
  const [useCustomCommand, setUseCustomCommand] = useState(false);
  const [splitRange, setSplitRange] = useState({ startPage: "", endPage: "" });
  const [maxPages, setMaxPages] = useState(0);
  const [errorMessage, setErrorMessage] = useState("");
  const [showTerminalOutput, setShowTerminalOutput] = useState(false);
  const [showProgressBar, setShowProgressBar] = useState(true);
  const [showPrivacyPopup, setShowPrivacyPopup] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [darkMode, setDarkMode] = useTheme();
  const [fileInputError, setFileInputError] = useState("");
  const [terminalData, setTerminalData] = useState("");
  const [progressInfo, setProgressInfo] = useState({ current: 0, total: 0, currentPage: 0 });
  const acceptsMultiple = activeTab === 'compress' || activeTab === 'merge';
  const terminalRef = useRef(null);
  const settingsButtonRef = useRef(null);
  const settingsPanelRef = useRef(null);
  const settingsCloseRef = useRef(null);
  const tabButtonRefs = useRef({});
  const privacyPopupRef = useRef(null);
  const privacyTriggerRef = useRef(null);
  const organizeDirtyRef = useRef(false);
  const handleOrganizeDirty = useCallback((dirty) => {
    organizeDirtyRef.current = dirty;
  }, []);

  // Simplified advanced PDF settings
  const [advancedSettings, setAdvancedSettings] = useState({
    compatibilityLevel: "1.4",
    colorImageSettings: {
      downsample: true,
      resolution: 300
    }
  });
  const [useAdvancedSettings, setUseAdvancedSettings] = useState(false);

  // Auto-scroll terminal output to bottom
  useEffect(() => {
    if (terminalRef.current) {
      terminalRef.current.scrollTop = terminalRef.current.scrollHeight;
    }
  }, [terminalData]);

  useEffect(() => {
    if (!showPrivacyPopup) return;

    const closeOnOutsideClick = (event) => {
      if (
        !privacyPopupRef.current?.contains(event.target) &&
        !privacyTriggerRef.current?.contains(event.target)
      ) {
        setShowPrivacyPopup(false);
      }
    };
    const closeOnEscape = (event) => {
      if (event.key === "Escape") setShowPrivacyPopup(false);
    };

    document.addEventListener("pointerdown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [showPrivacyPopup]);

  useEffect(() => {
    if (!settingsOpen) return;

    const panel = settingsPanelRef.current;
    const focusableSelector = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    const getFocusable = () => Array.from(panel.querySelectorAll(focusableSelector))
      .filter((element) => element.getClientRects().length > 0);

    settingsCloseRef.current?.focus();
    const handleKeyDown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setSettingsOpen(false);
        return;
      }

      if (event.key !== "Tab") return;
      const focusable = getFocusable();
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      settingsButtonRef.current?.focus();
    };
  }, [settingsOpen]);

  // Function to extract progress information from terminal output
  const parseProgressFromOutput = (output) => {
    // Extract total pages from "Processing pages X through Y"
    const totalPagesMatch = output.match(/Processing pages \d+ through (\d+)/);
    if (totalPagesMatch) {
      const totalPages = parseInt(totalPagesMatch[1]);
      setProgressInfo(prev => ({ ...prev, total: totalPages }));
    }

    // Extract current page from "Page X" 
    const currentPageMatch = output.match(/^Page (\d+)$/);
    if (currentPageMatch) {
      const currentPage = parseInt(currentPageMatch[1]);
      setProgressInfo(prev => ({
        ...prev,
        currentPage: currentPage,
        current: currentPage // Update current to match the page being processed
      }));
    }
  };

  async function convertImagesToPdf(inputFiles) {
    setState("loading");
    setProgressInfo({ current: 0, total: inputFiles.length, currentPage: 0 });

    try {
      const pdfDoc = await PDFDocument.create();

      for (let i = 0; i < inputFiles.length; i++) {
        setProgressInfo({ current: i, total: inputFiles.length, currentPage: i + 1 });
        const fileObj = inputFiles[i];
        const imageBytes = await fileObj.file.arrayBuffer();

        let image;
        if (fileObj.file.type === 'image/jpeg' || fileObj.file.type === 'image/jpg') {
          image = await pdfDoc.embedJpg(imageBytes);
        } else if (fileObj.file.type === 'image/png') {
          image = await pdfDoc.embedPng(imageBytes);
        } else {
          console.warn(`Unsupported image format skipping: ${fileObj.file.type}`);
          continue;
        }

        const page = pdfDoc.addPage([image.width, image.height]);
        page.drawImage(image, {
          x: 0,
          y: 0,
          width: image.width,
          height: image.height,
        });
      }

      const pdfBytes = await pdfDoc.save();
      const blob = new Blob([pdfBytes], { type: "application/pdf" });
      const pdfURL = window.URL.createObjectURL(blob);

      setDownloadLinks([{
        url: pdfURL,
        filename: `converted-${Date.now()}.pdf`,
        operation: 'convert'
      }]);
      setState("toBeDownloaded");

    } catch (error) {
      setState("error");
      setErrorMessage(handleError(error, "Image to PDF processing failed"));
    }
    setTerminalData("");
    setProgressInfo({ current: 0, total: 0, currentPage: 0 });
  }

  async function processPDF(operation, inputFiles, filename) {
    if (operation === 'convert' && convertType === 'imgToPdf') {
      await convertImagesToPdf(inputFiles);
      return;
    }

    if (operation === 'convert' && convertType === 'pdfToImg') {
      setState("loading");
      setTerminalData("");
      setProgressInfo({ current: 0, total: 0, currentPage: 0 });

      try {
        const images = await convertPdfToImages(inputFiles[0].file, convertFormat, (current, total) => {
          setProgressInfo({ current, total, currentPage: current });
        });

        if (images.length === 1) {
          // If the PDF is only 1 page, download directly as an image file
          const imgURL = window.URL.createObjectURL(images[0].data);
          const ext = convertFormat === 'jpeg' ? 'jpg' : 'png';
          setDownloadLinks([{
            url: imgURL,
            filename: `${filename.replace('.pdf', '')}.${ext}`,
            operation: 'convert'
          }]);
        } else {
          // For multi-page PDFs, bundle them into a zip
          const zip = new JSZip();
          images.forEach(img => {
            zip.file(img.filename, img.data);
          });

          const zipBlob = await zip.generateAsync({ type: 'blob' });
          const zipURL = window.URL.createObjectURL(zipBlob);

          setDownloadLinks([{
            url: zipURL,
            filename: `${filename.replace('.pdf', '')}-images.zip`,
            operation: 'convert'
          }]);
        }

        setState("toBeDownloaded");
      } catch (error) {
        setState("error");
        setErrorMessage(handleError(error, "PDF to Image Extract failed"));
      }
      setProgressInfo({ current: 0, total: 0, currentPage: 0 });
      return;
    }

    if (operation === 'compress') {
      setState("loading");
      setTerminalData("");
      setProgressInfo({ current: 0, total: 0, currentPage: 0 });

      try {
        const results = [];
        for (let i = 0; i < inputFiles.length; i++) {
          const fileObj = inputFiles[i];
          setProgressInfo({ current: 0, total: 0, currentPage: 0, file: i + 1 });

          let dataObject = {
            operation: 'compress',
            pdfSetting: useCustomCommand ? null : pdfSetting,
            customCommand: useCustomCommand ? customCommand : null,
            advancedSettings: useAdvancedSettings ? advancedSettings : null,
            showTerminalOutput: showTerminalOutput,
            showProgressBar: showProgressBar,
            psDataURL: fileObj.url
          };

          const result = await _GSPS2PDF(
            dataObject,
            null,
            (showTerminalOutput || showProgressBar) ? (outputText) => {
              if (showTerminalOutput) setTerminalData(prev => prev + outputText + '\n');
              if (showProgressBar) parseProgressFromOutput(outputText);
            } : null
          );

          if (result.error) {
            throw new Error(`File ${fileObj.filename} failed to compress: ${result.error}`);
          }

          const { pdfURL, size } = await loadPDFData(result.pdfDataURL, fileObj.filename);
          results.push({
            url: pdfURL,
            filename: getOutputFilename(fileObj.filename, 'compress'),
            operation: 'compress',
            originalSize: fileObj.file.size,
            size,
            pdfURL
          });
        }

        if (results.length === 1) {
          setDownloadLinks([{
            url: results[0].url,
            filename: results[0].filename,
            operation: 'compress',
            originalSize: results[0].originalSize,
            size: results[0].size
          }]);
        } else {
          const zip = new JSZip();
          const zipNames = uniqueFilenames(results.map(res => res.filename));
          for (const [i, res] of results.entries()) {
            const blobResp = await fetch(res.url);
            const blobData = await blobResp.blob();
            zip.file(zipNames[i], blobData);
          }
          const zipBlob = await zip.generateAsync({ type: 'blob' });
          const zipURL = window.URL.createObjectURL(zipBlob);
          results.forEach(res => window.URL.revokeObjectURL(res.url));

          setDownloadLinks([{
            url: zipURL,
            filename: `compressed-pdfs-${Date.now()}.zip`,
            operation: 'compress',
            fileCount: results.length,
            originalSize: results.reduce((sum, res) => sum + res.originalSize, 0),
            size: results.reduce((sum, res) => sum + res.size, 0)
          }]);
        }
        setState("toBeDownloaded");
      } catch (error) {
        setState("error");
        setErrorMessage(handleError(error, "Compression failed"));
      }
      setProgressInfo({ current: 0, total: 0, currentPage: 0 });
      return;
    }

    setState("loading");
    setTerminalData(""); // Clear previous terminal data
    setProgressInfo({ current: 0, total: 0, currentPage: 0 }); // Reset progress

    try {
      let dataObject = {
        operation,
        pdfSetting: useCustomCommand ? null : (operation === 'compress' ? pdfSetting : '/default'),
        customCommand: useCustomCommand ? customCommand : null,
        advancedSettings: useAdvancedSettings ? advancedSettings : null,
        showTerminalOutput: showTerminalOutput, // Pass terminal output setting to worker
        showProgressBar: showProgressBar // Pass progress bar setting to worker
      };

      if (operation === 'merge') {
        dataObject.files = inputFiles.map(file => file.url);
      } else if (operation === 'split') {
        dataObject.psDataURL = inputFiles[0].url;
        dataObject.splitRange = {
          startPage: parseInt(splitRange.startPage, 10),
          endPage: parseInt(splitRange.endPage, 10)
        };
      }

      const result = await _GSPS2PDF(
        dataObject,
        null, // responseCallback (not used in promise version)
        (showTerminalOutput || showProgressBar) ? (outputText) => {
          // Update terminal output if enabled
          if (showTerminalOutput) {
            setTerminalData(prev => prev + outputText + '\n');
          }
          // Parse progress information if progress bar is enabled
          if (showProgressBar) {
            parseProgressFromOutput(outputText);
          }
        } : null // outputCallback
      );

      // Check for errors in the result
      if (result.error) {
        console.error("Processing failed:", result.error);
        setState("error");
        setErrorMessage(result.error);
        setProgressInfo({ current: 0, total: 0, currentPage: 0 }); // Reset progress on error
        return;
      }

      const { pdfURL, size: newSize } = await loadPDFData(result.pdfDataURL, filename);

      setDownloadLinks([{
        url: pdfURL,
        filename: getOutputFilename(filename, operation),
        operation
      }]);
      setState("toBeDownloaded");
      setProgressInfo({ current: 0, total: 0, currentPage: 0 }); // Reset progress when done

    } catch (error) {
      setState("error");
      setErrorMessage(handleError(error, "Operation failed"));
      setProgressInfo({ current: 0, total: 0, currentPage: 0 }); // Reset progress on error
    }
  }

  function getOutputFilename(originalName, operation) {
    const baseName = originalName.replace('.pdf', '');
    switch (operation) {
      case 'compress':
        return `${baseName}-compressed.pdf`;
      case 'merge':
        return `merged-${Date.now()}.pdf`;
      case 'split':
        return `${baseName}-split-${splitRange.startPage}-${splitRange.endPage}.pdf`;
      default:
        return `${baseName}-processed.pdf`;
    }
  }

  const changeHandler = async (event) => {
    let selectedFiles = Array.from(event.target.files);
    if (selectedFiles.length === 0) return;

    const errors = [];
    if (!acceptsMultiple && selectedFiles.length > 1) {
      errors.push('Only one file can be selected for this tool.');
      selectedFiles = selectedFiles.slice(0, 1);
    }

    const validFiles = [];
    const expectsImages = activeTab === 'convert' && convertType === 'imgToPdf';
    for (const file of selectedFiles) {
      if (expectsImages ? !file.type.startsWith('image/') : file.type !== 'application/pdf') {
        errors.push(expectsImages ? `${file.name} is not a supported image.` : `${file.name} is not a PDF.`);
        continue;
      }

      if (isFileTooLarge(file)) {
        errors.push(`${file.name} is too large (max 200MB).`);
        continue;
      }

      if (file.type === 'application/pdf') {
        const validPdf = await isPDF(file);
        if (!validPdf) {
          errors.push(`${file.name} is not a valid PDF.`);
          continue;
        }
      }

      validFiles.push(file);
    }
    setFileInputError(errors.join(" "));

    if (validFiles.length === 0) {
      if (event.target) event.target.value = null; // reset input
      return;
    }

    const fileObjects = validFiles.map(file => ({
      filename: file.name,
      url: window.URL.createObjectURL(file),
      file: file
    }));

    if (acceptsMultiple) {
      setFiles(prevFiles => [...prevFiles, ...fileObjects]);
    } else {
      // Clean up previous files
      files.forEach(file => {
        window.URL.revokeObjectURL(file.url);
      });
      fileObjects.slice(1).forEach(file => {
        window.URL.revokeObjectURL(file.url);
      });

      const primaryFile = fileObjects[0];
      setFiles([primaryFile]);

      // Calculate max pages for the selected file using pdf-lib (only for PDFs)
      if (primaryFile.file.type === 'application/pdf') {
        try {
          const arrayBuffer = await primaryFile.file.arrayBuffer();
          const pdfDoc = await PDFDocument.load(arrayBuffer, { ignoreEncryption: true });
          setMaxPages(pdfDoc.getPageCount());
        } catch (err) {
          handleError(err, "Failed to parse PDF pages for preview count");
          setMaxPages(0);
        }
      } else {
        setMaxPages(0);
      }
    }
    setState("selected");

    // Reset the input value so selecting the same file again triggers onChange
    event.target.value = null;
  };

  const handleDrop = (event) => {
    event.preventDefault();
    setIsDragOver(false);
    if (event.dataTransfer.files.length > 0) {
      changeHandler({ target: { files: event.dataTransfer.files, value: "" } });
    }
  };

  const removeFile = (indexToRemove) => {
    setFiles(prevFiles => {
      const newFiles = prevFiles.filter((_, index) => index !== indexToRemove);
      // Clean up blob URL
      window.URL.revokeObjectURL(prevFiles[indexToRemove].url);
      return newFiles;
    });

    // Update state if no files left
    if (files.length === 1) {
      setState("init");
      setFileInputError("");
    }
  };

  const moveFileUp = (index) => {
    if (index === 0) return;
    setFiles(prevFiles => {
      const newFiles = [...prevFiles];
      [newFiles[index - 1], newFiles[index]] = [newFiles[index], newFiles[index - 1]];
      return newFiles;
    });
  };

  const moveFileDown = (index) => {
    if (index === files.length - 1) return;
    setFiles(prevFiles => {
      const newFiles = [...prevFiles];
      [newFiles[index + 1], newFiles[index]] = [newFiles[index], newFiles[index + 1]];
      return newFiles;
    });
  };

  const clearAllFiles = () => {
    // Clean up blob URLs
    files.forEach(file => {
      window.URL.revokeObjectURL(file.url);
    });
    setFiles([]);
    setMaxPages(0);
    setState("init");
    setFileInputError("");
  };

  const addMoreFiles = () => {
    document.getElementById('files').click();
  };

  const onSubmit = (event) => {
    event.preventDefault();
    if (files.length === 0) return;

    // Validation
    if (activeTab === 'merge' && files.length < 2) {
      alert('Please select at least 2 PDF files to merge.');
      return;
    }

    if (activeTab === 'convert' && convertType === 'imgToPdf' && files.length === 0) {
      alert('Please select at least 1 image file.');
      return;
    }

    if (activeTab === 'split' && (!splitRange.startPage || !splitRange.endPage)) {
      alert('Please specify page range for splitting.');
      return;
    }

    if (activeTab === 'split') {
      const startPage = parseInt(splitRange.startPage, 10);
      const endPage = parseInt(splitRange.endPage, 10);
      const rangeError = validatePageRange(startPage, endPage, maxPages);
      if (rangeError) {
        alert(rangeError);
        return;
      }
    }

    if (useCustomCommand && !customCommand.trim()) {
      alert('Please enter a custom command or disable custom command mode.');
      return;
    }

    if (useCustomCommand) {
      const cmd = customCommand.trim();
      if (!cmd.includes('-sDEVICE=') || !cmd.includes('-sOutputFile=')) {
        alert('Custom command must include -sDEVICE= and -sOutputFile= parameters.');
        return;
      }
    }

    const primaryFilename = files[0]?.filename || 'output.pdf';
    processPDF(activeTab, files, primaryFilename);
  };

  const resetForm = () => {
    // Clean up blob URLs
    files.forEach(file => {
      window.URL.revokeObjectURL(file.url);
    });
    downloadLinks.forEach(link => {
      window.URL.revokeObjectURL(link.url);
    });

    setFiles([]);
    setDownloadLinks([]);
    setState("init");
    setSplitRange({ startPage: "", endPage: "" });
    setMaxPages(0);
    setErrorMessage("");
    setFileInputError("");
    setTerminalData(""); // Clear terminal output
    setProgressInfo({ current: 0, total: 0, currentPage: 0 }); // Reset progress
  };

  const resetSettings = () => {
    setShowProgressBar(true);
    setShowTerminalOutput(false);
    setUseCustomCommand(false);
    setCustomCommand("");
  };

  const processAgain = () => {
    // Keep the files but reset to selected state
    downloadLinks.forEach(link => {
      window.URL.revokeObjectURL(link.url);
    });
    setDownloadLinks([]);
    setState("selected");
    setErrorMessage("");
    setTerminalData(""); // Clear terminal output
    setProgressInfo({ current: 0, total: 0, currentPage: 0 }); // Reset progress
  };

  const renderFileInput = () => {
    let accept = "application/pdf";
    if (activeTab === 'convert') {
      accept = convertType === 'imgToPdf' ? "image/*" : "application/pdf";
    }
    const multiple = acceptsMultiple;

    return (
      <input
        type="file"
        accept={accept}
        multiple={multiple}
        name="files"
        onChange={changeHandler}
        id="files"
        className="hidden"
      />
    );
  };

  const isRearrangeable = activeTab === 'merge' || (activeTab === 'convert' && convertType === 'imgToPdf');

  // Pointer-based reordering shared with the Organize tab (mouse, touch, pen).
  const fileSortable = useSortable({
    axis: 'vertical',
    disabled: !isRearrangeable,
    onDrop: (key, gap) => {
      setFiles(prevFiles => {
        const fromIndex = prevFiles.findIndex(file => file.url === key);
        return fromIndex === -1 ? prevFiles : moveItems(prevFiles, [fromIndex], gap);
      });
    },
    getGhostLabel: (key) => files.find(file => file.url === key)?.filename,
  });
  const setFileListRef = useCallback((el) => {
    animationParent(el);
    fileSortable.setContainer(el);
  }, [animationParent, fileSortable.setContainer]);

  const switchTab = (tab) => {
    if (activeTab === tab) return true;
    if (state === "loading") return false;
    if ((files.length > 0 || state !== "init") &&
      !window.confirm("Switching tools will clear your current files and changes. Continue?")) {
      return false;
    }
    if (activeTab === 'organize' && organizeDirtyRef.current &&
      !window.confirm('Leaving Organize will discard the loaded PDF and page changes. Continue?')) {
      return false;
    }
    organizeDirtyRef.current = false;
    setActiveTab(tab);
    resetForm();
    return true;
  };

  const handleTabKeyDown = (event, index) => {
    const offset = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!offset) return;
    event.preventDefault();
    const nextIndex = (index + offset + TABS.length) % TABS.length;
    const nextTab = TABS[nextIndex];
    if (switchTab(nextTab.id)) tabButtonRefs.current[nextTab.id]?.focus();
  };

  const settingsChanged =
    !showProgressBar ||
    showTerminalOutput ||
    useCustomCommand ||
    customCommand !== "";

  return (
    <div className="app-shell min-h-screen">
      <header className="w-full border-b border-line bg-[var(--header)]">
        <nav className="mx-auto flex w-full items-center justify-between gap-3 px-4 py-2.5 sm:px-6 lg:px-8">
          <div className="flex items-center gap-2.5">
            <Logo />
            <div className="flex flex-col justify-center leading-tight">
              <h1 className="whitespace-nowrap text-xl font-bold tracking-[-0.025em] text-ink">
                PDF Pal
              </h1>
            </div>
          </div>
          <div className="flex items-center gap-3 sm:gap-4">
            <a href="https://gokul.it.com" target="_blank" rel="noopener noreferrer" className="text-link">
              Gokul.it.com
            </a>
            <button
              ref={settingsButtonRef}
              type="button"
              onClick={() => setSettingsOpen(true)}
              aria-label="Settings"
              title="Settings"
              aria-haspopup="dialog"
              className="icon-btn"
            >
              <SettingsIcon />
              {settingsChanged && <span className="absolute right-2 top-2 h-1.5 w-1.5 rounded-full bg-ink" aria-hidden="true" />}
            </button>
          </div>
        </nav>
      </header>
      <main className="w-full py-8">
        <section className="mx-auto w-full max-w-[1800px] px-4 text-center sm:px-6 lg:px-8">
          <div className="mb-10 space-y-3">
          <h2 className="mx-auto max-w-2xl text-xl font-semibold tracking-tight text-ink md:text-2xl">
            Just the five essentials.
          </h2>
          <p className="mx-auto max-w-2xl text-sm text-secondary md:text-base">
            Runs locally. Your files never leave your device.
          </p>
          </div>
          <div className="mb-3 flex justify-center">
            <div role="tablist" aria-label="PDF tools" className="segmented">
              {TABS.map((tab, index) => (
              <button
                key={tab.id}
                ref={(element) => { tabButtonRefs.current[tab.id] = element; }}
                id={`tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                aria-controls="tool-workspace"
                tabIndex={activeTab === tab.id ? 0 : -1}
                disabled={state === "loading"}
                onKeyDown={(event) => handleTabKeyDown(event, index)}
                onClick={() => switchTab(tab.id)}
              >
                {tab.label}
              </button>
            ))}
            </div>
          </div>
          <p className="mb-8 text-sm text-secondary" aria-live="polite">
            <span key={activeTab} className="fade-in inline-block">{TAB_DESCRIPTIONS[activeTab]}</span>
          </p>
        </section>

        <div className="pdf-workspace" data-tool={activeTab} id="tool-workspace" role="tabpanel" aria-labelledby={`tab-${activeTab}`}>

        {activeTab === 'organize' && (
          <Suspense
            fallback={
              <div className="card mb-8 text-center text-sm text-secondary">Loading Organize...</div>
            }
          >
            <OrganizePages
              showTerminalOutput={showTerminalOutput}
              showProgressBar={showProgressBar}
              onDirtyChange={handleOrganizeDirty}
            />
          </Suspense>
        )}

        {/* Tab Content */}
        {activeTab !== 'organize' && state !== "loading" && state !== "toBeDownloaded" && state !== "error" && (
        <div
          className="card relative mb-6 mx-auto w-full"
          onDragEnter={(e) => {
            e.preventDefault();
            if (e.dataTransfer.types?.includes('Files')) setIsDragOver(true);
          }}
          onDragOver={(e) => {
            e.preventDefault();
            if (e.dataTransfer.types && e.dataTransfer.types.includes('Files')) {
              setIsDragOver(true);
            }
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) setIsDragOver(false);
          }}
          onDrop={handleDrop}
        >
          {isDragOver && <DropOverlay>Drop your files here</DropOverlay>}
          {activeTab === 'convert' && (
            <div className="mb-5">
              <div className="flex justify-center px-4">
                <div className="grid grid-cols-2 gap-4 w-full max-w-[500px]">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      if (convertType !== 'pdfToImg') {
                        setConvertType('pdfToImg');
                        clearAllFiles();
                      }
                    }}
                    aria-pressed={convertType === 'pdfToImg'}
                    className="choice"
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true" className="h-8 w-8" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.75}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M7 21h10a2 2 0 002-2V9.414a1 1 0 00-.293-.707l-5.414-5.414A1 1 0 0012.586 3H7a2 2 0 00-2 2v14a2 2 0 002 2z" />
                        <path strokeLinecap="round" strokeLinejoin="round" d="M12 11v6m0 0l-3-3m3 3l3-3" />
                      </svg>
                    <span>PDF to Image</span>
                  </button>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      if (convertType !== 'imgToPdf') {
                        setConvertType('imgToPdf');
                        clearAllFiles();
                      }
                    }}
                    aria-pressed={convertType === 'imgToPdf'}
                    className="choice"
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true" className="h-8 w-8" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.75}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                      </svg>
                    <span>Images to PDF</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          <Dropzone
            title={acceptsMultiple
              ? 'Drop PDFs here or click to browse'
              : activeTab === 'convert' && convertType === 'imgToPdf'
                ? 'Drop images here or click to browse'
                : 'Drop PDF here or click to browse'}
            hint={activeTab === 'convert' && convertType === 'imgToPdf' ? 'Image files only' : 'PDF only · Up to 200 MB per file'}
            label={acceptsMultiple
              ? `Browse for PDF files to ${activeTab}`
              : activeTab === 'convert' && convertType === 'imgToPdf'
                ? 'Browse for an image file'
                : 'Browse for a PDF file'}
            error={fileInputError}
            onBrowse={() => {
              setFileInputError("");
              document.getElementById('files')?.click();
            }}
          />

          {files.length > 0 && (
            <div className="mt-6 pt-6 border-t border-line">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between mb-4 gap-4">
                <span className="text-base font-semibold text-ink">
                  {files.length} file{files.length > 1 ? 's' : ''} selected
                </span>
                <button
                  type="button"
                  className="btn btn-danger btn-sm self-start sm:self-auto"
                  onClick={clearAllFiles}
                  title="Clear all files"
                >
                  Clear All
                </button>
              </div>

              <div ref={setFileListRef} className="space-y-3">
                {files.map((file, index) => (
                  <div
                    key={file.url}
                    data-sort-key={isRearrangeable ? file.url : undefined}
                    className={`flex items-center justify-between p-4 bg-surface-subtle border border-line rounded-[var(--radius)] ${isRearrangeable ? 'cursor-grab active:cursor-grabbing select-none hover:border-line-strong transition-colors' : ''} ${fileSortable.draggingKey === file.url ? 'opacity-40' : ''}`}
                    style={isRearrangeable ? { touchAction: 'manipulation', WebkitTouchCallout: 'none' } : undefined}
                  >
                    <div className="flex-1 min-w-0 flex items-center gap-3">
                      {isRearrangeable && (
                        <div className="text-secondary shrink-0">
                          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 8h16M4 16h16" /></svg>
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-ink">{file.filename}</p>
                        <p className="text-xs text-secondary">{formatFileSize(file.file.size)}</p>
                      </div>
                    </div>
                    {isRearrangeable && files.length > 1 && (
                      <div className="flex flex-col items-center gap-1 ml-3 px-2 border-l border-line">
                        <button
                          type="button"
                          disabled={index === 0}
                          className="px-2 py-1 text-secondary transition-colors enabled:hover:bg-surface-hover enabled:hover:text-ink disabled:opacity-30"
                          onClick={() => moveFileUp(index)}
                          title="Move file up"
                          aria-label={`Move ${file.filename} up`}
                        >
                          <svg aria-hidden="true" className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M5 15l7-7 7 7" /></svg>
                        </button>
                        <button
                          type="button"
                          disabled={index === files.length - 1}
                          className="px-2 py-1 text-secondary transition-colors enabled:hover:bg-surface-hover enabled:hover:text-ink disabled:opacity-30"
                          onClick={() => moveFileDown(index)}
                          title="Move file down"
                          aria-label={`Move ${file.filename} down`}
                        >
                          <svg aria-hidden="true" className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 9l-7 7-7-7" /></svg>
                        </button>
                      </div>
                    )}
                    <button
                      type="button"
                      className="ml-4 p-2 text-secondary transition-colors hover:bg-danger-surface hover:text-danger"
                      onClick={() => removeFile(index)}
                      title="Remove file"
                      aria-label={`Remove ${file.filename}`}
                    >
                      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                      </svg>
                    </button>
                  </div>
                ))}

                {acceptsMultiple && (
                  <button
                    type="button"
                    className="w-full flex items-center justify-center gap-2 p-4 border-2 border-dashed border-line-strong text-sm font-medium text-secondary transition-colors hover:border-secondary hover:bg-surface-hover hover:text-ink"
                    onClick={addMoreFiles}
                  >
                    <span className="text-xl font-bold">+</span>
                    Add more files
                  </button>
                )}

                {activeTab === 'convert' && convertType === 'pdfToImg' && (
                  <div className="pt-4 mt-2 border-t border-line">
                    <div className="space-y-3">
                      <label htmlFor="convert-format" className="block text-sm font-medium text-ink">
                        Output Format:
                      </label>
                      <select
                        id="convert-format"
                        value={convertFormat}
                        onChange={(e) => setConvertFormat(e.target.value)}
                        className="input"
                      >
                        <option value="png">PNG Images</option>
                        <option value="jpeg">JPG/JPEG Images</option>
                      </select>
                    </div>
                  </div>
                )}

                {activeTab === 'split' && (
                  <div className="pt-4 mt-2 border-t border-line">
                    <div className="space-y-3">
                      <label className="block text-sm font-medium text-ink flex justify-between items-center">
                        <span>Page Range:</span>
                        {maxPages > 0 && (
                          <span className="text-xs text-secondary bg-surface-hover px-2 py-1 rounded-md">
                            Max Pages: {maxPages}
                          </span>
                        )}
                      </label>
                      <div className="flex items-center gap-4">
                        <input
                          type="number"
                          placeholder="Start page"
                          aria-label="Start page"
                          value={splitRange.startPage}
                          onChange={(e) => setSplitRange(prev => ({ ...prev, startPage: e.target.value }))}
                          min="1"
                          max={maxPages > 0 ? maxPages : undefined}
                          className="input min-w-0 flex-1"
                        />
                        <span className="text-secondary font-medium">to</span>
                        <input
                          type="number"
                          placeholder="End page"
                          aria-label="End page"
                          value={splitRange.endPage}
                          onChange={(e) => setSplitRange(prev => ({ ...prev, endPage: e.target.value }))}
                          min="1"
                          max={maxPages > 0 ? maxPages : undefined}
                          className="input min-w-0 flex-1"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {activeTab !== 'convert' && (
                  <PdfQualitySettings
                    showPreset={activeTab === 'compress'}
                    preset={pdfSetting}
                    onPresetChange={setPdfSetting}
                    advancedEnabled={useAdvancedSettings}
                    onAdvancedEnabledChange={setUseAdvancedSettings}
                    advanced={advancedSettings}
                    onAdvancedChange={setAdvancedSettings}
                    overridden={useCustomCommand}
                  />
                )}
              </div>
            </div>
          )}
        </div>
        )}

        {activeTab !== 'organize' && state !== "loading" && state !== "toBeDownloaded" && state !== "error" && (
          <form onSubmit={onSubmit} className="space-y-8">
            {renderFileInput()}
            {state === "selected" && (
              <div className="text-center">
                <button
                  type="submit"
                  className="btn btn-primary px-8 py-4 text-base"
                >
                  {activeTab === 'convert' ? (convertType === 'pdfToImg' ? 'Extract Images' : 'Create PDF') : `${activeTab.charAt(0).toUpperCase() + activeTab.slice(1)} PDF${files.length > 1 || activeTab === 'merge' ? 's' : ''}`}
                </button>
              </div>
            )}
          </form>
        )}

        {state === "loading" && (
          <div className="card text-center space-y-4">
            <div className="spinner mx-auto mb-4" role="status" aria-label="Processing" />
            <p className="text-lg font-medium text-ink">
              {activeTab === 'compress' && files.length > 1
                ? `Compressing file ${progressInfo.file ?? files.length} of ${files.length}...`
                : `Processing your PDF${activeTab === 'merge' ? 's' : ''}...`}
            </p>

            {/* Progress Bar */}
            {showProgressBar && (progressInfo.total > 0 || progressInfo.currentPage > 0) && (
              <div className="bg-surface-subtle border border-line rounded-[var(--radius)] p-4 mt-4">
                <div className="flex items-center justify-between mb-3">
                  <h4 className="text-sm font-semibold text-ink">
                    Processing Progress
                  </h4>
                  <span className="text-sm text-secondary">
                    {progressInfo.total > 0
                      ? `Page ${progressInfo.currentPage} of ${progressInfo.total}`
                      : `Page ${progressInfo.currentPage}`
                    }
                  </span>
                </div>
                {progressInfo.total > 0 ? (
                  <>
                    <div
                className="progress-track mb-2"
                role="progressbar"
                aria-label="Processing progress"
                aria-valuemin={0}
                aria-valuemax={progressInfo.total}
                aria-valuenow={progressInfo.current}
              >
                <div className="progress-bar" style={{ width: `${(progressInfo.current / progressInfo.total) * 100}%` }} />
              </div>
                    <div className="flex justify-between text-xs text-secondary">
                      <span>{Math.round((progressInfo.current / progressInfo.total) * 100)}% Complete</span>
                      <span>{progressInfo.current}/{progressInfo.total} pages</span>
                    </div>
                  </>
                ) : (
                  <div className="flex items-center justify-center py-2">
                    <div className="animate-pulse text-sm text-secondary">
                      Processing page {progressInfo.currentPage}...
                    </div>
                  </div>
                )}
              </div>
            )}

          </div>
        )}

        {state === "error" && (
          <div className="rounded-[var(--radius-lg)] border border-danger-line bg-danger-surface p-6 text-center">
            <div className="mb-4 text-danger">
              <p className="text-lg font-semibold mb-2">An error occurred while processing your PDF:</p>
              <div className="rounded-[var(--radius)] border border-danger-line bg-surface p-4 text-left">
                <pre className="text-sm text-danger whitespace-pre-wrap break-words font-mono">
                  {errorMessage}
                </pre>
              </div>
            </div>
            <button onClick={resetForm} className="btn btn-danger">
              Try Again
            </button>
          </div>
        )}

        {state === "toBeDownloaded" && (
          <div className="card fade-in mx-auto w-full max-w-2xl text-center">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full border border-line-strong text-ink">
              <svg aria-hidden="true" className="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="m5 12 4 4L19 6" />
              </svg>
            </div>
            <h3 className="mb-2 text-xl font-semibold text-ink">{downloadLinks[0]?.fileCount > 1 ? 'Your files are ready' : 'Your file is ready'}</h3>
            <p className="mb-6 text-sm text-secondary">
              {activeTab === 'compress'
                ? downloadLinks.length === 1 && downloadLinks[0].originalSize != null
                  ? `${downloadLinks[0].fileCount > 1 ? `${downloadLinks[0].fileCount} files · ` : ''}${formatFileSize(downloadLinks[0].originalSize)} → ${formatFileSize(downloadLinks[0].size)} · ${downloadLinks[0].size < downloadLinks[0].originalSize ? `${Math.round((1 - downloadLinks[0].size / downloadLinks[0].originalSize) * 100)}% saved` : 'No reduction possible'}`
                  : 'Your compressed files are ready to download.'
                : activeTab === 'merge'
                  ? 'Your PDFs are combined in one file.'
                  : activeTab === 'split'
                    ? 'Your selected pages are ready to download.'
                    : activeTab === 'organize'
                      ? 'Your pages are arranged in a new PDF.'
                      : 'Your converted file is ready to download.'}
            </p>

            <div className="mb-6 flex flex-col items-center justify-center gap-3">
              {downloadLinks.map((link, i) => (
                <a key={i} href={link.url} download={link.filename}
                  className="btn btn-success w-full px-6 py-3 text-base sm:w-auto">
                  <svg aria-hidden="true" className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4" />
                    <polyline points="7 10 12 15 17 10" />
                    <line x1="12" y1="15" x2="12" y2="3" />
                  </svg>
                  <span>{link.fileCount > 1 ? 'Download ZIP' : 'Download'}</span>
                </a>
              ))}
            </div>

            <div className="flex flex-col items-center justify-center gap-3 border-t border-line pt-5 sm:flex-row">
              <button
                onClick={processAgain}
                className="btn btn-ghost w-full sm:w-auto"
              >
                Edit input
              </button>
              <button
                onClick={resetForm}
                className="btn btn-secondary w-full sm:w-auto"
              >
                Start over
              </button>
            </div>
          </div>
        )}

        {showTerminalOutput && activeTab !== 'organize' && (
          <section className="mt-4 rounded-[var(--radius)] border border-line bg-gray-900 p-4 text-gray-100" aria-label="Processing log">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-sm font-medium">Terminal output</h3>
              <span className="text-xs text-gray-400">{state === 'loading' ? 'Live' : 'Ready'}</span>
            </div>
            <div ref={terminalRef} className="max-h-40 overflow-y-auto rounded-[var(--radius)] bg-gray-950 p-3">
              <pre className="whitespace-pre-wrap break-words font-mono text-xs text-gray-200">{terminalData || 'Processing output will appear here.'}</pre>
            </div>
          </section>
        )}
        </div>
      </main>

        {/* Footer */}
        <footer className="w-full border-t border-line py-4">
          <div className="mx-auto flex w-full max-w-[1800px] flex-col items-center justify-center gap-3 px-4 text-sm sm:flex-row sm:justify-between sm:px-6 lg:px-8">
            <div className="relative flex flex-wrap items-center justify-center gap-x-5 gap-y-1">
              <a
                href="https://github.com/Gokul-Sloth/PDF-Pal"
                target="_blank"
                rel="noopener noreferrer"
                className="text-link"
              >
                <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path fillRule="evenodd" d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.531 1.032 1.531 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z" clipRule="evenodd" /></svg>
                <span>GitHub</span>
              </a>
              <button
                type="button"
                ref={privacyTriggerRef}
                aria-expanded={showPrivacyPopup}
                aria-controls="privacy-popup"
                onClick={() => setShowPrivacyPopup((open) => !open)}
                className="text-link"
              >
                <ShieldIcon />
                Privacy &amp; Security
              </button>
              {showPrivacyPopup && (
                <div
                  id="privacy-popup"
                  ref={privacyPopupRef}
                  role="region"
                  aria-label="Privacy and security details"
                  className="absolute bottom-full left-1/2 z-50 -translate-x-1/2 sm:left-0 sm:translate-x-0 mb-3 w-80 max-w-[calc(100vw-2rem)] popover fade-in p-5 text-left text-sm text-secondary"
                >
                  <div className="mb-3 flex items-center justify-between gap-3">
                    <h3 className="font-semibold text-ink">Privacy &amp; Security</h3>
                    <button
                      type="button"
                      onClick={() => setShowPrivacyPopup(false)}
                      className="px-2 py-1 font-medium text-secondary transition-colors hover:bg-surface-hover hover:text-ink"
                      aria-label="Close privacy details"
                    >
                      Close
                    </button>
                  </div>
                  <ul className="list-disc space-y-1.5 pl-5 marker:text-line-strong">
                    <li>All processing is done locally in your browser using PDF.js, pdf-lib, and Ghostscript.</li>
                    <li>Nothing ever leaves your device - No uploads, No servers, No logs, No file names collected.</li>
                    <li>Fully open-source libraries.</li>
                    <li>No account required. No login. No email.</li>
                    <li>Your PDFs stay yours. Always.</li>
                  </ul>
                </div>
              )}
            </div>
            <p className="text-sm text-secondary">&copy; 2026 · AGPLv3</p>
          </div>
        </footer>
      {settingsOpen && (
        <div
          className="fade-in fixed inset-0 z-[100] bg-black/40"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setSettingsOpen(false);
          }}
        >
          <section
            ref={settingsPanelRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="settings-title"
            className="settings-panel absolute inset-y-0 right-0 flex h-full w-full max-w-full flex-col border-l border-line bg-surface shadow-lg sm:w-[380px]"
          >
            <header className="flex items-center justify-between border-b border-line px-5 py-4">
              <h2 id="settings-title" className="text-lg font-semibold text-ink">Settings</h2>
              <button
                ref={settingsCloseRef}
                type="button"
                onClick={() => setSettingsOpen(false)}
                aria-label="Close settings"
                title="Close settings"
                className="icon-btn icon-btn-plain"
              >
                <svg aria-hidden="true" className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <path d="m18 6-12 12M6 6l12 12" />
                </svg>
              </button>
            </header>

            <div className="flex-1 space-y-6 overflow-y-auto px-5 py-5">
              <section>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-secondary">General</h3>
                <div className="divide-y divide-line">
                  <SettingToggle
                    id="setting-theme"
                    label="Dark theme"
                    description="Switch between light and dark."
                    checked={darkMode}
                    onChange={setDarkMode}
                  />
                  <SettingToggle
                    id="setting-progress"
                    label="Show progress bar"
                    description="Display progress while processing."
                    checked={showProgressBar}
                    onChange={setShowProgressBar}
                  />
                </div>
              </section>

              <section>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-secondary">Advanced</h3>
                <div className="divide-y divide-line">
                  <SettingToggle
                    id="setting-terminal"
                    label="Show terminal output"
                    description="View raw processing logs."
                    checked={showTerminalOutput}
                    onChange={setShowTerminalOutput}
                  />
                  <SettingToggle
                    id="setting-custom-command"
                    label="Use custom Ghostscript command"
                    description="For power users. Overrides presets."
                    checked={useCustomCommand}
                    onChange={setUseCustomCommand}
                  />
                  {useCustomCommand && (
                    <div className="space-y-2 py-4">
                      <label htmlFor="custom-command" className="block text-sm font-medium text-ink">Ghostscript command arguments</label>
                      <textarea
                        id="custom-command"
                        rows="5"
                        value={customCommand}
                        onChange={(event) => setCustomCommand(event.target.value)}
                        placeholder="-sDEVICE=pdfwrite -sOutputFile=output.pdf ..."
                        className="input resize-y font-mono text-xs"
                      />
                      <p className="text-xs text-secondary">Include -sDEVICE= and -sOutputFile=.</p>
                    </div>
                  )}
                </div>
              </section>
            </div>

            <footer className="border-t border-line px-5 py-4">
              <button
                type="button"
                onClick={resetSettings}
                className="text-link"
              >
                Reset to defaults
              </button>
            </footer>
          </section>
        </div>
      )}
    </div>
  );
}

export default App;
