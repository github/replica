import { useId } from "react"
import type { PropsWithChildren } from "react"

import { ArrowLeftIcon, ArrowUpRightIcon } from "@primer/octicons-react"
import { Text } from "@primer/react-brand"

import { RepositoryNavigationItem } from "@components/repository-navigation-item"

import type { HubSettingsLayoutData } from "./types"
import "./styles.css"

/** Lays out Hub settings like GitHub's: a section list beside the selected page, or one at a time on narrow screens. */
export function HubSettingsLayout({
  children,
  data,
}: PropsWithChildren<{ data: HubSettingsLayoutData }>) {
  const groupId = useId()

  return (
    <div className="hub-settings-layout" data-view={data.view}>
      <nav className="hub-settings-layout__navigation" aria-label={data.navigationLabel}>
        <Text as="p" size="300" weight="semibold" className="hub-settings-layout__title">
          {data.title}
        </Text>

        {data.groups.map((group, index) => (
          <div key={group.label} className="hub-settings-layout__group">
            <span id={`${groupId}-${index}`} className="hub-settings-layout__group-label">
              {group.label}
            </span>

            <ul className="hub-settings-layout__list" aria-labelledby={`${groupId}-${index}`}>
              {group.items.map((item) => (
                <li key={item.section} className="hub-settings-layout__item">
                  <RepositoryNavigationItem
                    href={item.path}
                    icon={item.icon}
                    label={item.label}
                    ariaLabel={item.opensPage ? `${item.label}, ${data.opensPageLabel}` : undefined}
                    selected={data.selectedSection === item.section}
                  />

                  {item.opensPage ? (
                    <ArrowUpRightIcon
                      className="hub-settings-layout__page-hint"
                      size={16}
                      aria-hidden="true"
                    />
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>

      <div className="hub-settings-layout__content">
        <a className="hub-settings-layout__back" href={data.backPath}>
          <ArrowLeftIcon size={16} />
          {data.backLabel}
        </a>

        {children}
      </div>
    </div>
  )
}
