import { Heading, Label, Text } from "@primer/react"

import { EnsembleSeatAvatar } from "@components/ensemble-seat-avatar"
import { ensembleSeatMarks } from "@components/ensemble-seat-avatar/constants"
import type { EnsembleSeatId } from "@utils/ensemble-session/types"

import "./styles.css"

export interface EnsembleSeatCardProps {
  seat: EnsembleSeatId
  name: string
  responsibility: string
  mutationScope: string[]
  status: string
}

/** One seat's public contract and what it has done in this session. */
export function EnsembleSeatCard({
  seat,
  name,
  responsibility,
  mutationScope,
  status,
}: EnsembleSeatCardProps) {
  return (
    <article className="ensemble-seat-card" aria-label={`${name} seat`}>
      <header className="ensemble-seat-card__header">
        <EnsembleSeatAvatar seat={seat} size={40} />
        <div>
          <Heading as="h3" className="ensemble-seat-card__name">
            {name}
          </Heading>
          <Text className="ensemble-seat-card__discipline">
            {ensembleSeatMarks[seat].discipline}
          </Text>
        </div>
      </header>
      <Text as="p" className="ensemble-seat-card__responsibility">
        {responsibility}
      </Text>
      <div className="ensemble-seat-card__scope">
        <Text className="ensemble-seat-card__scope-label">May change</Text>
        <div className="ensemble-seat-card__labels">
          {mutationScope.length ? (
            mutationScope.map((kind) => (
              <Label key={kind} variant="secondary">
                {kind}
              </Label>
            ))
          ) : (
            <Label variant="secondary">nothing; directs and reviews</Label>
          )}
        </div>
      </div>
      <Text as="p" className="ensemble-seat-card__status">
        {status}
      </Text>
    </article>
  )
}
