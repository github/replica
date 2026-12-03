import { useState, type ReactNode } from "react"

import { HubAlert } from "@components/hub-alert"
import { SharePasswordField } from "@components/share-password-field"
import { generateSharePassword } from "@utils/generate-share-password"
import type { SharePasswordFormData } from "./types"

import "./styles.css"

/** The generated password, the public-access warning and the actions that follow them. */
export function SharePasswordFields({
  password,
  disabled,
  children,
}: {
  password: SharePasswordFormData
  disabled?: boolean
  children: ReactNode
}) {
  const [blank, setBlank] = useState(false)
  return (
    <div className="share-password-fields">
      <HubAlert
        title={password.warning.title}
        description={
          blank && password.blankNote
            ? `${password.warning.description} ${password.blankNote}`
            : password.warning.description
        }
        variant="warning"
        layout="compact"
      />
      <SharePasswordField
        labels={password.labels}
        name="share_link[password]"
        required={password.required}
        minLength={password.minLength}
        disabled={disabled}
        generate={generateSharePassword}
        onValueChange={(value) => setBlank(value === "")}
      />
      {children}
    </div>
  )
}
