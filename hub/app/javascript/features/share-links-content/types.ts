import type { ReactNode, Ref } from "react"

export interface ShareLinksContentLabels {
  heading: string
  description?: ReactNode
  externalHeading: string
  externalDescription: string
  noBuildHeading: string
  noBuildLabel: string
  emptyHeading: string
  emptyLabel: string
}

export interface ShareLinksContentProps {
  labels: ShareLinksContentLabels
  headingRef?: Ref<HTMLHeadingElement>
  headingTrailing?: ReactNode
  feedback?: ReactNode
  externalFeedback?: ReactNode
  form?: ReactNode
  formUnavailable?: ReactNode
  links: ReactNode
  hasLinks: boolean
  showEmpty?: boolean
  listRef?: Ref<HTMLUListElement>
  listBusy?: boolean
  beforeLinks?: ReactNode
  afterLinks?: ReactNode
}
