import { Close } from './icons';
import { BTN_GHOST } from './ui';

// The ✕ in a dialog or panel header: a 36 px ghost button. The name stays "Đóng" for screen readers and tests.
export function CloseButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" aria-label="Đóng" onClick={onClick} className={`${BTN_GHOST} !w-9 !px-0`}>
      <Close />
    </button>
  );
}
