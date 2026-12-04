import React from 'react'
import type { BuildConfig, SavedProject } from '@shared/types'
import { I18nProvider } from './i18n-react'
import { Home } from './components/Home'
import { Builder } from './components/Builder'
import { KeyManager } from './components/KeyManager'
import { AboutDialog } from './components/AboutDialog'

type View = 'home' | 'builder' | 'keys'

interface EditSession {
  cfg: BuildConfig
  projectId?: string
  /** 每次进入构建页递增，强制重挂载 Builder，避免沿用上一次的表单状态 */
  key: number
}

function Shell(): React.ReactElement {
  const [view, setView] = React.useState<View>('home')
  const [projects, setProjects] = React.useState<SavedProject[]>([])
  const [session, setSession] = React.useState<EditSession | null>(null)
  const [aboutOpen, setAboutOpen] = React.useState(false)
  const seq = React.useRef(0)

  const reload = React.useCallback(async () => {
    setProjects(await window.api.listProjects())
  }, [])

  React.useEffect(() => {
    void reload()
  }, [reload])

  const createNew = async (): Promise<void> => {
    const defaults = await window.api.getDefaults()
    seq.current += 1
    setSession({ cfg: defaults as BuildConfig, key: seq.current })
    setView('builder')
  }

  const openProject = async (p: SavedProject): Promise<void> => {
    // 老项目可能缺少新增字段，合并当前默认值兜底
    const defaults = await window.api.getDefaults()
    seq.current += 1
    setSession({ cfg: { ...defaults, ...p.config } as BuildConfig, projectId: p.id, key: seq.current })
    setView('builder')
  }

  const removeProject = async (id: string): Promise<void> => {
    await window.api.deleteProject(id)
    await reload()
  }

  const backHome = (): void => {
    setView('home')
    void reload()
  }

  if (view === 'builder' && session) {
    return (
      <Builder
        key={session.key}
        initial={session.cfg}
        projectId={session.projectId}
        onBack={backHome}
        onSaved={backHome}
      />
    )
  }

  if (view === 'keys') {
    return <KeyManager onBack={backHome} />
  }

  return (
    <>
      <Home
        projects={projects}
        onReload={() => void reload()}
        onCreate={() => void createNew()}
        onOpen={openProject}
        onDelete={(id) => void removeProject(id)}
        onOpenKeys={() => setView('keys')}
        onOpenAbout={() => setAboutOpen(true)}
      />
      {aboutOpen ? <AboutDialog onClose={() => setAboutOpen(false)} /> : null}
    </>
  )
}

export default function App(): React.ReactElement {
  return (
    <I18nProvider>
      <Shell />
    </I18nProvider>
  )
}
