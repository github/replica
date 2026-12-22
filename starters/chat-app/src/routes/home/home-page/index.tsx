import type { HomePageProps } from "./types"
import styles from "./styles.module.css"

export function HomePage({ groups }: HomePageProps) {
  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <h1>Chat app prototypes</h1>
        <p>Pick a scene to open it as it appears in Slack or Microsoft Teams.</p>
      </header>
      {groups.map((group) => (
        <section key={group.platform} aria-labelledby={`${group.platform}-scenes`}>
          <h2 id={`${group.platform}-scenes`} className={styles.platform}>
            {group.label}
          </h2>
          <ul className={styles.list}>
            {group.scenes.map((scene) => (
              <li key={scene.id} className={styles.item}>
                <span className={styles.title}>{scene.link}</span>
                {scene.description && (
                  <span className={styles.description}>{scene.description}</span>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </main>
  )
}
