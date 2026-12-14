import { Component } from "react"

import styles from "./styles.module.css"
import type { PayloadBoundaryProps, PayloadBoundaryState } from "./types"

/** Keeps one bad payload from blanking the page, and says where the problem is. */
export class PayloadBoundary extends Component<PayloadBoundaryProps, PayloadBoundaryState> {
  state: PayloadBoundaryState = {}

  static getDerivedStateFromError(error: unknown): PayloadBoundaryState {
    return { message: error instanceof Error ? error.message : String(error) }
  }

  componentDidUpdate(previous: PayloadBoundaryProps) {
    if (this.state.message !== undefined && previous.payload !== this.props.payload) {
      this.setState({ message: undefined })
    }
  }

  render() {
    if (this.state.message === undefined) return this.props.children

    return (
      <div className={styles.error} role="alert">
        <strong className={styles.title}>This payload could not be rendered</strong>
        <span>
          <code className={styles.location}>{this.props.location}</code>: {this.state.message}
        </span>
      </div>
    )
  }
}
