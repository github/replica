import type { PropsWithChildren } from "react"

import { ArrowLeftIcon, ArrowUpRightIcon } from "@primer/octicons-react"
import { Heading, Link, NavList, VisuallyHidden } from "@primer/react"

import type { HubSettingsLayoutData } from "./types"
import "./styles.css"

/** Lays out Hub settings like GitHub's: a section list beside the selected page, or one at a time on narrow screens. */
export function HubSettingsLayout({
  children,
  data,
}: PropsWithChildren<{ data: HubSettingsLayoutData }>) {
  return (
    <div className="hub-settings-layout" data-view={data.view}>
      <div className="hub-settings-layout__navigation">
        <Heading as="h2" variant="small" className="hub-settings-layout__title">
          {data.title}
        </Heading>

        <NavList aria-label={data.navigationLabel}>
          {data.groups.map((group) => (
            <NavList.Group key={group.label} title={group.label}>
              {group.items.map(({ icon: Icon, ...item }) => (
                <NavList.Item
                  key={item.section}
                  href={item.path}
                  aria-current={data.selectedSection === item.section ? "page" : undefined}
                >
                  <NavList.LeadingVisual>
                    <Icon />
                  </NavList.LeadingVisual>
                  {item.label}
                  {item.opensPage ? <VisuallyHidden>, {data.opensPageLabel}</VisuallyHidden> : null}
                  {item.opensPage ? (
                    <NavList.TrailingVisual>
                      <ArrowUpRightIcon aria-hidden="true" />
                    </NavList.TrailingVisual>
                  ) : null}
                </NavList.Item>
              ))}
            </NavList.Group>
          ))}
        </NavList>
      </div>

      <div className="hub-settings-layout__content">
        <Link className="hub-settings-layout__back" href={data.backPath}>
          <ArrowLeftIcon size={16} />
          {data.backLabel}
        </Link>

        {children}
      </div>
    </div>
  )
}
