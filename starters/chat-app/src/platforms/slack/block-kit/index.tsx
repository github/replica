import { Block, BlockKitProvider, Mrkdwn } from "@nkootstra/block-kit"
import "@nkootstra/block-kit/styles.css"

import type { SlackBlock } from "@data/scenes/model"

import { emojiImageUrl } from "./emoji"
import { PayloadBoundary } from "./payload-boundary"
import type { BlockKitScopeProps, BlockListProps, MrkdwnTextProps } from "./types"

const emoji = { imageUrl: emojiImageUrl }

/** Gives Block Kit content its theme, action callback and `sbk-root` styling scope. */
export function BlockKit({ colorScheme, surface, onAction, children }: BlockKitScopeProps) {
  return (
    <BlockKitProvider
      emoji={emoji}
      onAction={(action) => onAction(action.action_id)}
      surface={surface}
      theme={colorScheme}
    >
      <div className="sbk-root">{children}</div>
    </BlockKitProvider>
  )
}

function BlockItem({ block, index }: { block: unknown; index: number }) {
  if (
    typeof block !== "object" ||
    block === null ||
    typeof (block as SlackBlock).type !== "string"
  ) {
    throw new Error('Expected an object with a string "type".')
  }
  return <Block block={block as SlackBlock} index={index} />
}

function Items({ blocks }: BlockListProps) {
  if (!Array.isArray(blocks)) throw new Error("Expected an array of blocks.")

  return (
    <div className="sbk-blocks">
      {blocks.map((block, index) => (
        <PayloadBoundary key={index} location={`blocks[${index}]`} payload={block}>
          <BlockItem block={block} index={index} />
        </PayloadBoundary>
      ))}
    </div>
  )
}

/** Renders Block Kit blocks. A block that cannot render shows its index instead of a blank page. */
export function BlockList({ blocks }: BlockListProps) {
  return (
    <PayloadBoundary location="blocks" payload={blocks}>
      <Items blocks={blocks} />
    </PayloadBoundary>
  )
}

/** Renders a mrkdwn string, the fallback text of a message that has no blocks. */
export function MrkdwnText({ text }: MrkdwnTextProps) {
  return (
    <PayloadBoundary location="text" payload={text}>
      <Mrkdwn text={text} />
    </PayloadBoundary>
  )
}
