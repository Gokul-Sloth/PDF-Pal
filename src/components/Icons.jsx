// Shared stroke icons: one 24px grid and one line weight, colored by the parent.

function StrokeIcon({ className = 'h-5 w-5', children }) {
  return (
    <svg aria-hidden="true" className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      {children}
    </svg>
  );
}

export const SettingsIcon = (props) => (
  <StrokeIcon {...props}>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
  </StrokeIcon>
);

export const RotateLeftIcon = (props) => (
  <StrokeIcon {...props}>
    <path d="M3 4v5h5M3.6 14.5A8.5 8.5 0 1 0 5.6 6L3 9" />
  </StrokeIcon>
);

export const RotateRightIcon = (props) => (
  <StrokeIcon {...props}>
    <path d="M21 4v5h-5M20.4 14.5A8.5 8.5 0 1 1 18.4 6L21 9" />
  </StrokeIcon>
);

export const ShieldIcon = (props) => (
  <StrokeIcon {...props}>
    <path d="M12 3 5 5.5V11c0 4.5 2.9 8.1 7 10 4.1-1.9 7-5.5 7-10V5.5L12 3Z" />
    <path d="m9 12 2.2 2.2L15.2 10" />
  </StrokeIcon>
);

export const UploadIcon = () => (
  <StrokeIcon className="upload-icon">
    <path d="M12 16V4M7.5 8.5 12 4l4.5 4.5" />
    <path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />
  </StrokeIcon>
);

// The app icon, shared with the favicon set in public/
export const Logo = () => (
  <img src={`${import.meta.env.BASE_URL}android-chrome-192x192.png`} alt="PDF Pal logo" width="32" height="32" className="h-8 w-8 shrink-0" />
);
