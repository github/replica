import { Icon } from "../icons"
import styles from "./styles.module.css"
import type { ToastProps } from "./types"

/** The live region stays mounted so screen readers announce each new message. */
export function Toast({ message }: ToastProps) {
  return (
    <div className={styles.region} role="status" aria-live="polite">
      {message && (
        <p className={styles.toast}>
          <Icon name="check" size={18} />
          {message}
        </p>
      )}
    </div>
  )
}
