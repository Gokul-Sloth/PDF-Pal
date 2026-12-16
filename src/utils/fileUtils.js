export async function isPDF(file) {
  if (!file) return false;
  try {
    const buf = await file.slice(0, 5).arrayBuffer();
    const bytes = new Uint8Array(buf);
    // PDF magic: %PDF-
    return bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
  } catch (err) {
    console.warn("Failed to read magic bytes for file:", file?.name, err);
    return false; // Safely reject unreadable files
  }
}

export function isFileTooLarge(file, maxMb = 200) {
  if (!file) return false;
  return file.size > maxMb * 1024 * 1024;
}

/** Makes names unique for use in one archive: "a.pdf", "a.pdf" becomes "a.pdf", "a (2).pdf". */
export const uniqueFilenames = (names) => {
  const used = new Set();
  return names.map((name) => {
    const dot = name.lastIndexOf('.');
    const base = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : '';
    let candidate = name;
    for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = `${base} (${n})${ext}`;
    used.add(candidate.toLowerCase());
    return candidate;
  });
};
