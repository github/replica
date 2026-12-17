import { Text } from "@primer/react-brand"
import { useState, type ReactNode } from "react"

import { SharePasswordField } from "@components/share-password-field"
import { generateSharePassword } from "@utils/generate-share-password"
import type { SharePasswordFormData } from "./types"

import "./styles.css"

/** The generated password and the actions that follow it. */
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
      <SharePasswordField
        labels={password.labels}
        name="share_link[password]"
        required={password.required}
        minLength={password.minLength}
        disabled={disabled}
        generate={generateSharePassword}
        onValueChange={(value) => setBlank(value === "")}
      />
      {blank && password.blankNote ? (
        <Text as="p" size="100" role="status" className="share-password-fields__note">
          {password.blankNote}
        </Text>
      ) : null}
      {children}
    </div>
  )
}
