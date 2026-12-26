import { useEffect, useState, type InputHTMLAttributes } from 'react';

type NumberInputProps = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'type' | 'value' | 'min' | 'max' | 'onChange' | 'onBlur'
> & {
  value: number;
  min?: number;
  max?: number;
  onChange: (value: number) => void;
};

/**
 * A number box that keeps what is being typed and passes on only numbers in
 * range. Leaving it empty or below `min` changes nothing: "1" may be the start
 * of "150". Anything above `max` counts as `max`.
 */
export function NumberInput({ value, min, max, onChange, ...rest }: NumberInputProps) {
  const [draft, setDraft] = useState<string | null>(null);

  // The value was changed elsewhere, or not to what was typed: show it.
  useEffect(() => {
    setDraft((text) => (text !== null && Number(text) !== value ? null : text));
  }, [value]);

  return (
    <input
      {...rest}
      type="number"
      value={draft ?? value}
      min={min}
      max={max}
      onChange={(e) => {
        setDraft(e.target.value);
        const typed = e.target.valueAsNumber;
        if (!Number.isFinite(typed) || (min !== undefined && typed < min)) return;
        onChange(max === undefined ? typed : Math.min(typed, max));
      }}
      onBlur={() => setDraft(null)}
    />
  );
}
