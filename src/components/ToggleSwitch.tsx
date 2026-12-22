interface ToggleSwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  label?: string;
}

export function ToggleSwitch({ checked, onChange, label }: ToggleSwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation();
        onChange(!checked);
      }}
      className="zm-toggle cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-500"
      style={{
        background: checked
          ? 'linear-gradient(135deg, #EC4899 0%, #8B5CF6 100%)'
          : 'rgba(148, 163, 184, 0.38)',
      }}
    >
      <span
        className="zm-toggle-thumb"
        style={{
          transform: checked ? 'translateX(15px)' : 'translateX(0px)',
        }}
      />
    </button>
  );
}
