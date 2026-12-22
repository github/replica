import { useRef, useState } from "react"

import { Button, Heading, LinkButton, Text } from "@primer/react"

import { AddHubAdministrators } from "@features/add-hub-administrators"
import type { HubAdministratorSearchResults } from "@features/add-hub-administrators/types"
import { HubAdministrationPage } from "@features/hub-administration-page"

import type { HubAdminsPageData } from "./types"
import "./styles.css"

/** Lists administrators and confirms additions from existing Hub users. */
export function HubAdminsPage({
  data,
  addAdministratorError,
  onSearch,
  pending,
}: {
  data: HubAdminsPageData
  addAdministratorError?: string | null
  onSearch: (query: string) => Promise<HubAdministratorSearchResults>
  pending?: boolean
}) {
  const [adding, setAdding] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  return (
    <HubAdministrationPage data={data}>
      {data.addAdministrator ? (
        <div className="hub-admins-page__list-header">
          <Heading as="h2" variant="small">
            {data.administratorsLabel}
          </Heading>
          <Button ref={trigger} type="button" variant="primary" onClick={() => setAdding(true)}>
            {data.addLabel}
          </Button>
        </div>
      ) : null}

      {data.users.length ? (
        <ul className="hub-admins-page__users">
          {data.users.map((user) => (
            <li key={user.id} className="hub-admins-page__user">
              <div>
                <strong>{user.name ?? user.login ?? "Profile unavailable"}</strong>
                <Text as="p">{user.login ? `@${user.login}` : "Login unavailable"}</Text>
                <Text as="p" size="small">
                  {user.identity}
                </Text>
                <Text as="p">{user.role}</Text>
              </div>

              <LinkButton href={user.confirmationPath} variant="default">
                {user.actionLabel}
              </LinkButton>
            </li>
          ))}
        </ul>
      ) : (
        <Text as="p">{data.emptyLabel}</Text>
      )}

      {data.nextPath ? (
        <LinkButton href={data.nextPath} variant="default">
          {data.nextLabel}
        </LinkButton>
      ) : null}

      {adding && data.addAdministrator ? (
        <AddHubAdministrators
          data={data.addAdministrator}
          errorMessage={addAdministratorError}
          onSearch={onSearch}
          pending={pending}
          onClose={() => {
            setAdding(false)
            trigger.current?.focus()
          }}
        />
      ) : null}
    </HubAdministrationPage>
  )
}
