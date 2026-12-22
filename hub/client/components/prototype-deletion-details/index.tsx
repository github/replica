import { Text } from "@primer/react"

import styles from "./styles.module.css"

export function PrototypeDeletionDetails({
  branchName,
  questionId,
}: {
  branchName: string
  questionId: string
}) {
  return (
    <div className={styles.details}>
      <Text as="p" id={questionId}>
        Are you sure you want to delete <strong>{branchName}</strong>?
      </Text>
      <ul className={styles.consequences}>
        <li>Your branch &quot;{branchName}&quot; will be deleted from the repository.</li>
        <li>Share links will stop working.</li>
        <li>Prototypes branched off yours are not affected.</li>
      </ul>
    </div>
  )
}
