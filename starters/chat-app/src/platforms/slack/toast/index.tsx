import { CheckIcon } from "../icons"
import styles from "./styles.module.css"
import type { ToastProps } from "./types"

export function Toast({ message }: ToastProps) {
  return (
    <div aria-live="polite" className={styles.region} role="status">
      {message && (
        <p className={styles.toast}>
          <CheckIcon size={16} />
          {message}
        </p>
      )}
    </div>
  )
}
