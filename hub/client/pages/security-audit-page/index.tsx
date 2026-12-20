import { CheckIcon } from "@primer/octicons-react"
import { ActionList, ActionMenu, Button, LinkButton, PageHeader, Text } from "@primer/react"

import { HubAlert } from "@components/hub-alert"
import { HubToast } from "@components/hub-toast"
import { RepositoryWorkspace } from "@features/repository-workspace"
import { HubAdministrationWorkspace } from "@features/hub-administration-workspace"

import type { SecurityAuditPageData } from "./types"
import "./styles.css"

/** Displays only the server-authorized audit scope, with no export or mutation controls. */
export function SecurityAuditPage({ data }: { data: SecurityAuditPageData }) {
  const content = (
    <section className="security-audit-page">
      <PageHeader>
        <PageHeader.TitleArea>
          <PageHeader.Title as="h1">{data.heading}</PageHeader.Title>
        </PageHeader.TitleArea>
        <PageHeader.Description>
          <Text as="p" size="medium" className="primer-text-muted">
            {data.description}
          </Text>
        </PageHeader.Description>
      </PageHeader>
      <div className="security-audit-page__scope">
        <Text as="span">{data.scopeLabel}</Text>
        <ActionMenu>
          <ActionMenu.Button aria-label={data.scopeLabel} size="small">
            {data.scopes.find((scope) => scope.id === data.selectedScopeId)?.label}
          </ActionMenu.Button>
          <ActionMenu.Overlay align="start" width="medium">
            <ActionList>
              <ActionList.Group>
                {data.scopes.map((scope) => {
                  const selected = scope.id === data.selectedScopeId
                  return (
                    <ActionList.LinkItem
                      key={scope.id}
                      href={scope.path}
                      aria-current={selected ? "page" : undefined}
                      active={selected}
                    >
                      {selected ? (
                        <ActionList.LeadingVisual>
                          <CheckIcon size={16} />
                        </ActionList.LeadingVisual>
                      ) : null}
                      {scope.label}
                    </ActionList.LinkItem>
                  )
                })}
              </ActionList.Group>
            </ActionList>
          </ActionMenu.Overlay>
        </ActionMenu>
      </div>
      {data.scopesUnavailableMessage ? (
        <HubAlert title={data.scopesUnavailableMessage} variant="warning" />
      ) : null}
      {data.notice ? <HubToast title={data.notice} /> : null}
      <Text as="p">{data.retention}</Text>
      {!data.workspace && !data.administrationWorkspace ? (
        <div className="security-audit-page__actions">
          <LinkButton href={data.repositoriesPath} variant="default">
            {data.repositoriesLabel}
          </LinkButton>
          <form action={data.signOutPath} method="post">
            <input type="hidden" name="_method" value="delete" />

            <Button type="submit" variant="default">
              {data.signOutLabel}
            </Button>
          </form>
        </div>
      ) : null}
      {data.events.length ? (
        <div
          className="security-audit-page__records"
          role="region"
          aria-label={data.heading}
          tabIndex={0}
        >
          <table>
            <caption className="security-audit-page__caption">{data.heading}</caption>
            <thead>
              <tr>
                {Object.entries(data.columns).map(([key, label]) => (
                  <th key={key} scope="col">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.events.map((event) => (
                <tr key={event.id}>
                  <td>
                    <time dateTime={event.time}>{event.time}</time>
                  </td>
                  <td>
                    <code>{event.action}</code>
                  </td>
                  <td>{event.actor}</td>
                  <td>
                    {event.context.length ? (
                      <dl className="security-audit-page__context">
                        {event.context.map((field) => (
                          <div key={field.label}>
                            <dt>{field.label}</dt>
                            <dd>{field.value}</dd>
                          </div>
                        ))}
                      </dl>
                    ) : (
                      "No additional details"
                    )}
                  </td>
                  <td>{event.outcome}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Text as="p">{data.emptyLabel}</Text>
      )}
      {data.nextPath ? (
        <LinkButton href={data.nextPath} variant="default">
          {data.nextLabel}
        </LinkButton>
      ) : null}
    </section>
  )
  return data.workspace ? (
    <RepositoryWorkspace data={data.workspace}>{content}</RepositoryWorkspace>
  ) : data.administrationWorkspace ? (
    <HubAdministrationWorkspace data={data.administrationWorkspace}>
      {content}
    </HubAdministrationWorkspace>
  ) : (
    <main>{content}</main>
  )
}
