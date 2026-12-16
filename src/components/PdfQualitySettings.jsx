import SettingToggle from './SettingToggle.jsx';

// Ghostscript -dPDFSETTINGS presets
const PRESETS = {
  '/screen': 'Smallest',
  '/ebook': 'Small',
  '/printer': 'Medium',
  '/prepress': 'High',
};
const COMPATIBILITY_LEVELS = ['1.3', '1.4', '1.5', '1.6', '1.7'];

const labelClass = 'mb-1.5 block text-sm font-medium text-ink';

/** Output quality options, shown with the selected files. The preset only affects Compress. */
export default function PdfQualitySettings({
  showPreset,
  preset,
  onPresetChange,
  advancedEnabled,
  onAdvancedEnabledChange,
  advanced,
  onAdvancedChange,
  overridden,
}) {
  const { resolution, downsample } = advanced.colorImageSettings;
  const updateColorImages = (change) => onAdvancedChange((previous) => ({
    ...previous,
    colorImageSettings: { ...previous.colorImageSettings, ...change },
  }));

  return (
    <fieldset disabled={overridden} className="m-0 mt-2 min-w-0 border-0 border-t border-line p-0 pt-4">
      <legend className="sr-only">PDF quality</legend>

      {overridden && (
        <p className="mb-3 text-xs text-secondary">
          Your custom Ghostscript command is on, so these settings are not used. Turn it off in Settings to change them.
        </p>
      )}

      <div className={overridden ? 'opacity-50' : ''}>
        {showPreset && (
          <div className="mb-2">
            <label htmlFor="quality-preset" className={labelClass}>Quality preset</label>
            <select id="quality-preset" value={preset} onChange={(event) => onPresetChange(event.target.value)} className="input">
              {Object.entries(PRESETS).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </div>
        )}

        <SettingToggle
          id="quality-advanced"
          label="Advanced quality settings"
          description="Set image resolution and PDF compatibility."
          checked={advancedEnabled}
          onChange={onAdvancedEnabledChange}
        />

        {advancedEnabled && (
          <div className="grid gap-4 pb-1 pt-2 sm:grid-cols-2">
            <div>
              <label htmlFor="quality-resolution" className={labelClass}>Color image resolution (DPI)</label>
              <input
                id="quality-resolution"
                type="number"
                min="72"
                max="1200"
                value={resolution}
                onChange={(event) => updateColorImages({ resolution: parseInt(event.target.value, 10) || 300 })}
                className="input"
              />
            </div>
            <div>
              <label htmlFor="quality-compatibility" className={labelClass}>PDF compatibility</label>
              <select
                id="quality-compatibility"
                value={advanced.compatibilityLevel}
                onChange={(event) => onAdvancedChange((previous) => ({ ...previous, compatibilityLevel: event.target.value }))}
                className="input"
              >
                {COMPATIBILITY_LEVELS.map((version) => (
                  <option key={version} value={version}>PDF {version}</option>
                ))}
              </select>
            </div>
            <label className="flex items-center gap-2 text-sm text-ink sm:col-span-2">
              <input
                type="checkbox"
                checked={downsample}
                onChange={(event) => updateColorImages({ downsample: event.target.checked })}
                className="h-4 w-4 accent-[var(--accent)]"
              />
              Downsample color images
            </label>
          </div>
        )}
      </div>
    </fieldset>
  );
}
