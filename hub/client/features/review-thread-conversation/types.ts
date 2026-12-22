import type { ReviewCommentMutation } from "@hooks/use-review-comments/types"
import type { ReviewConversationDraft } from "@hooks/use-review-thread-conversation/types"
import type { AnchorPoint } from "@utils/review-anchor/types"
import type {
  ReviewCommentsCopy,
  ReviewReactionContent,
  ReviewThread,
} from "@utils/review-comment/types"

/** Conversation actions whose failures can include a detail from Hub. */
export type ReviewConversationAction =
  "reply" | "edit" | "delete" | "restore" | "resolution" | "reaction" | "read" | "mark-unread"

export interface ReviewThreadConversationProps {
  thread: ReviewThread
  drafts?: Map<number, ReviewConversationDraft>
  anchorPoint: AnchorPoint | null
  bodyMaximumBytes: number
  mutation: ReviewCommentMutation | null
  copy: ReviewCommentsCopy
  readOnly?: boolean
  notificationId?: number
  notificationMessageId?: number
  onNotificationMessageOpened?: (commentId: number) => void
  onClose: () => void
  onDraftStateChange: (active: boolean) => void
  onReply: (body: string) => Promise<boolean>
  onEdit: (commentId: number, body: string) => Promise<boolean>
  onDelete: (commentId: number) => Promise<boolean>
  /** Restores the viewer's own deleted reply while its Undo lasts. */
  onRestore?: (commentId: number) => Promise<boolean>
  onResolve: () => Promise<boolean>
  onReopen: () => Promise<boolean>
  onAddReaction?: (commentId: number, content: ReviewReactionContent) => Promise<boolean>
  onRemoveReaction?: (commentId: number, content: ReviewReactionContent) => Promise<boolean>
  onMarkRead?: (activityVersion: number) => Promise<boolean>
  onMarkUnread?: () => Promise<boolean>
  /** Returns the detail to add to a failed action's own error. */
  failureDetail?: (action: ReviewConversationAction, commentId: number) => string | undefined
}
