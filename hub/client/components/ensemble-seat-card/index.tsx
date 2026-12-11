import { Heading, Label, Text } from "@primer/react"

import "./styles.css"

export interface EnsembleSeatCardProps {
  name: string
  responsibility: string
  mutationScope: string[]
  status: string
}

/** One seat's public contract and what it has done in this session. */
export function EnsembleSeatCard({
  name,
  responsibility,
  mutationScope,
  status,
}: EnsembleSeatCardProps) {
  return (
    <article className="ensemble-seat-card" aria-label={`${name} seat`}>
      <Heading as="h3" className="ensemble-seat-card__name">
        {name}
      </Heading>
      <Text as="p" className="ensemble-seat-card__responsibility">
        {responsibility}
      </Text>
      <div className="ensemble-seat-card__scope">
        <Text className="ensemble-seat-card__scope-label">May change:</Text>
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
      <Text as="p" className="ensemble-seat-card__status">
        {status}
      </Text>
    </article>
  )
}
