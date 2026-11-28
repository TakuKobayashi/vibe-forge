import { Button, Input } from '@heroui/react'
import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
} from '@simplewebauthn/browser'
import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser'
import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Boxes,
  CalendarDays,
  ChevronDown,
  CircleHelp,
  Compass,
  Cpu,
  Fingerprint,
  GitPullRequest,
  Globe,
  Layers3,
  LogOut,
  Menu,
  Plus,
  Search,
  Sparkles,
  X,
} from 'lucide-react'
import { AnimatePresence, MotionConfig, motion } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { categories, projectInput } from '../shared/projects'
import type { Project } from '../shared/projects'
import { api, post } from './api'
import { samples } from './samples'

type User = { email: string }
type Panel = 'login' | 'register' | 'create' | 'detail' | 'guide'
const yen = new Intl.NumberFormat('ja-JP', {
  style: 'currency',
  currency: 'JPY',
})
const categoryIcons = {
  Webアプリ: Globe,
  'AI・自動化': Cpu,
  デザイン: Layers3,
  'ツール・その他': Boxes,
}
const guide = [
  ['依頼を登録', '作りたいもの、予算、希望納期を登録して、参加者を募ります。'],
  [
    '人とAIで共同開発',
    '実装、レビュー、テスト、AIへの指示など、得意な方法で参加します。',
  ],
  [
    '成果を受け取る',
    'VibeForgeの構想では、決済後に成果物を取得し、貢献に応じて報酬を分配します。',
  ],
]

function Modal({
  title,
  children,
  close,
}: {
  title: string
  children: ReactNode
  close: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    return () => {
      dialog?.close()
    }
  }, [])
  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-labelledby="dialog-title"
      onCancel={(event) => {
        event.preventDefault()
        close()
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) close()
      }}
    >
      <motion.div
        className="dialog-inner"
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
      >
        <div className="dialog-header">
          <h2 id="dialog-title">{title}</h2>
          <Button className="icon-button" aria-label="閉じる" onPress={close}>
            <X size={21} />
          </Button>
        </div>
        {children}
      </motion.div>
    </dialog>
  )
}

function Hero({ create }: { create: () => void }) {
  return (
    <section className="hero" aria-labelledby="hero-title">
      <div className="hero-grid" aria-hidden="true" />
      <div className="hero-art" aria-hidden="true">
        <div className="orbit orbit-outer" />
        <div className="orbit orbit-inner" />
        <motion.div
          className="prism"
          animate={{ y: [0, -13, 0], rotate: [-7, -3, -7] }}
          transition={{ duration: 7, ease: 'easeInOut', repeat: Infinity }}
        >
          <div className="prism-top" />
          <div className="prism-side" />
          <div className="prism-front" />
          <div className="prism-halo" />
          <div className="prism-core">
            <Sparkles size={54} strokeWidth={1.35} />
          </div>
        </motion.div>
        <motion.span
          className="spark spark-a"
          animate={{ opacity: [0.35, 1, 0.35], scale: [0.8, 1.15, 0.8] }}
          transition={{ duration: 3.5, repeat: Infinity }}
        >
          ✦
        </motion.span>
        <motion.span
          className="spark spark-b"
          animate={{ opacity: [1, 0.35, 1] }}
          transition={{ duration: 4.4, repeat: Infinity }}
        >
          ✧
        </motion.span>
        <span className="spark spark-c">+</span>
        <span className="spark spark-d">✦</span>
      </div>
      <div className="hero-content">
        <div className="hero-kicker">
          <Sparkles size={14} /> AI × 共同開発
        </div>
        <h1 id="hero-title">
          アイデアを、
          <br />
          <em>みんなの力で。</em>
        </h1>
        <p>
          つくりたいものに予算を。
          <br className="small-break" />
          人とAIが集まり、プロジェクトを前に進める。
        </p>
        <div className="hero-actions">
          <Button className="button primary" onPress={create}>
            <Plus size={17} />
            案件を登録
          </Button>
          <a className="hero-link" href="#projects">
            プロジェクトを見る <ArrowDownRight size={17} />
          </a>
        </div>
      </div>
    </section>
  )
}

function ProjectCard({
  project,
  open,
  position,
}: {
  project: Project
  open: () => void
  position: number
}) {
  const Icon = categoryIcons[project.category]
  return (
    <motion.article
      className={'project-card tone-' + categories.indexOf(project.category)}
      layout="position"
      initial={false}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.97 }}
      whileHover={{ y: -5 }}
      transition={{ duration: 0.22, delay: Math.min(position * 0.025, 0.12) }}
    >
      <div className="card-top">
        <span className="category-icon">
          <Icon size={20} strokeWidth={1.7} />
        </span>
        <span className="card-status">
          {project.sample ? 'サンプル' : '公開中'}
        </span>
      </div>
      <div className="card-category">{project.category}</div>
      <h3>{project.title}</h3>
      <p>{project.description}</p>
      <div className="card-bottom">
        <div>
          <span>プロジェクト予算</span>
          <strong>{yen.format(project.budget)}</strong>
        </div>
        <Button
          className="card-arrow"
          aria-label={project.title + 'の詳細'}
          onPress={open}
        >
          <ArrowUpRight size={19} />
        </Button>
      </div>
    </motion.article>
  )
}

export function Workspace() {
  const [projects, setProjects] = useState<Project[]>(samples)
  const [data, setData] = useState<'loading' | 'connected' | 'preview'>(
    'loading',
  )
  const [user, setUser] = useState<User | null>(null)
  const [panel, setPanel] = useState<Panel | null>(null)
  const [selected, setSelected] = useState<Project | null>(null)
  const [category, setCategory] = useState('すべて')
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState('newest')
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [menu, setMenu] = useState(false)
  const [createAfterAuth, setCreateAfterAuth] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    const options = { signal: controller.signal }
    void api<{ projects: Project[] }>('/projects', options)
      .then(({ projects }) => {
        setProjects(projects.length ? projects : samples)
        setData('connected')
      })
      .catch(() => {
        if (!controller.signal.aborted) setData('preview')
      })
    void api<{ user: User | null }>('/auth/session', options)
      .then(({ user }) => setUser(user))
      .catch(() => {})
    return () => controller.abort()
  }, [])

  function show(next: Panel) {
    setError('')
    setPanel(next)
    setMenu(false)
  }

  function create() {
    setCreateAfterAuth(!user)
    show(user ? 'create' : 'register')
  }

  function account() {
    setCreateAfterAuth(false)
    show('login')
  }

  async function authorize(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      if (!browserSupportsWebAuthn())
        throw new Error('このブラウザではパスキーを利用できません。')
      if (panel === 'register') {
        const optionsJSON = await post<PublicKeyCredentialCreationOptionsJSON>(
          '/auth/register/options',
          { email },
        )
        const credential = await startRegistration({ optionsJSON })
        const result = await post<{ user: User }>('/auth/register/verify', {
          challenge: optionsJSON.challenge,
          credential,
        })
        setUser(result.user)
        setNotice('アカウントを作成しました。')
      } else {
        const optionsJSON = await post<PublicKeyCredentialRequestOptionsJSON>(
          '/auth/login/options',
        )
        const credential = await startAuthentication({ optionsJSON })
        const result = await post<{ user: User }>('/auth/login/verify', {
          challenge: optionsJSON.challenge,
          credential,
        })
        setUser(result.user)
        setNotice('パスキーでログインしました。')
      }
      setPanel(createAfterAuth ? 'create' : null)
      setCreateAfterAuth(false)
    } catch (error) {
      setError(
        error instanceof Error ? error.message : '認証を完了できませんでした。',
      )
    } finally {
      setBusy(false)
    }
  }

  async function logout() {
    setBusy(true)
    try {
      await post('/auth/logout')
      setUser(null)
      setNotice('ログアウトしました。')
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : 'ログアウトできませんでした。',
      )
    } finally {
      setBusy(false)
    }
  }

  async function submitProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const input = Object.fromEntries(new FormData(event.currentTarget))
    const result = projectInput.safeParse({
      ...input,
      budget: Number(input.budget),
    })
    if (!result.success) {
      setError('案件名、概要、予算、希望納期を確認してください。')
      return
    }
    setBusy(true)
    setError('')
    try {
      const { project } = await post<{ project: Project }>(
        '/projects',
        result.data,
      )
      setProjects((previous) => [
        project,
        ...previous.filter((item) => !item.sample),
      ])
      setCategory('すべて')
      setSearch('')
      setSort('newest')
      setData('connected')
      setPanel(null)
      setNotice('案件を公開しました。')
    } catch (error) {
      setError(
        error instanceof Error ? error.message : '案件を登録できませんでした。',
      )
    } finally {
      setBusy(false)
    }
  }

  const query = search.trim().toLowerCase()
  const listed = projects
    .filter(
      (project) =>
        (category === 'すべて' || category === project.category) &&
        (project.title + ' ' + project.description + ' ' + project.category)
          .toLowerCase()
          .includes(query),
    )
    .sort((a, b) =>
      sort === 'budget'
        ? b.budget - a.budget
        : b.createdAt.localeCompare(a.createdAt),
    )
  const close = () => {
    if (!busy) setPanel(null)
  }

  return (
    <MotionConfig reducedMotion="user">
      <div className="shell">
        <aside
          className={'sidebar' + (menu ? ' menu-open' : '')}
          aria-label="サイドメニュー"
        >
          <a href="/" className="brand">
            <span className="brand-mark">
              <Boxes size={22} strokeWidth={2.15} />
            </span>
            Vibe<span>Forge</span>
          </a>
          <nav className="sidebar-nav" aria-label="メイン">
            <a
              className="nav-item active"
              href="#projects"
              onClick={() => setMenu(false)}
            >
              <Compass size={19} />
              プロジェクトを探す
              <ChevronDown className="nav-arrow" size={15} />
            </a>
            <button type="button" className="nav-item" onClick={create}>
              <Plus size={19} />
              案件を登録
            </button>
            <button
              type="button"
              className="nav-item"
              onClick={() => show('guide')}
            >
              <CircleHelp size={19} />
              使い方
            </button>
          </nav>
          <div className="sidebar-bottom">
            <div className="sidebar-info">
              <span>
                <GitPullRequest size={17} />
              </span>
              <p>
                人とAIがつくる場所
                <br />
                <strong>共同開発ワークスペース</strong>
              </p>
            </div>
          </div>
        </aside>
        <div className="workspace">
          <header className="topbar">
            <div className="breadcrumb">
              <Button
                className="icon-button mobile-menu"
                aria-label="メニュー"
                aria-expanded={menu}
                onPress={() => setMenu(!menu)}
              >
                <Menu size={22} />
              </Button>
              <span>ワークスペース</span>
              <span className="separator">/</span>
              <strong>プロジェクト</strong>
            </div>
            {user ? (
              <div className="account">
                <span title={user.email}>{user.email}</span>
                <Button
                  className="icon-button"
                  aria-label="ログアウト"
                  isDisabled={busy}
                  onPress={logout}
                >
                  <LogOut size={17} />
                </Button>
              </div>
            ) : (
              <Button
                className="button secondary login-button"
                onPress={account}
              >
                <Fingerprint size={16} />
                ログイン
              </Button>
            )}
          </header>
          <main className="main-content">
            <Hero create={create} />
            <section
              className="projects"
              id="projects"
              aria-labelledby="projects-title"
            >
              <div className="section-heading">
                <div>
                  <h2 id="projects-title">プロジェクトを探す</h2>
                  <p>
                    {data === 'preview'
                      ? 'サンプル案件を表示中です。'
                      : projects[0]?.sample
                        ? 'サンプルから登録できる案件を確認できます。'
                        : '興味のあるプロジェクトを見つけよう。'}
                  </p>
                </div>
                <label className="search-box">
                  <Search size={18} aria-hidden="true" />
                  <Input
                    className="search-input"
                    aria-label="プロジェクトを検索"
                    placeholder="プロジェクトを検索"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                  />
                </label>
              </div>
              <div className="filter-row">
                <div className="filters" aria-label="カテゴリ">
                  {['すべて', ...categories].map((item) => (
                    <Button
                      className={
                        'filter' + (category === item ? ' selected' : '')
                      }
                      key={item}
                      aria-pressed={category === item}
                      onPress={() => setCategory(item)}
                    >
                      {item}
                    </Button>
                  ))}
                </div>
                <label className="sort">
                  <span className="sr-only">並び替え</span>
                  <select
                    value={sort}
                    onChange={(event) => setSort(event.target.value)}
                  >
                    <option value="newest">新着順</option>
                    <option value="budget">予算が高い順</option>
                  </select>
                  <ChevronDown size={15} aria-hidden="true" />
                </label>
              </div>
              <div className="project-grid" aria-busy={data === 'loading'}>
                <AnimatePresence initial={false}>
                  {listed.map((project, index) => (
                    <ProjectCard
                      key={project.id}
                      project={project}
                      position={index}
                      open={() => {
                        setSelected(project)
                        show('detail')
                      }}
                    />
                  ))}
                </AnimatePresence>
                {listed.length === 0 && (
                  <div className="empty">
                    <Search size={22} />
                    <p>条件に一致するプロジェクトがありません。</p>
                    <Button
                      className="button secondary"
                      onPress={() => {
                        setSearch('')
                        setCategory('すべて')
                      }}
                    >
                      条件をリセット
                    </Button>
                  </div>
                )}
              </div>
            </section>
          </main>
        </div>
      </div>
      <AnimatePresence>
        {notice && (
          <motion.div
            className="notice"
            role="status"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
          >
            {notice}
            <Button
              className="icon-button"
              aria-label="通知を閉じる"
              onPress={() => setNotice('')}
            >
              <X size={17} />
            </Button>
          </motion.div>
        )}
      </AnimatePresence>
      {(panel === 'login' || panel === 'register') && (
        <Modal
          key="auth"
          title={panel === 'login' ? 'パスキーでログイン' : 'アカウントを作成'}
          close={close}
        >
          <form className="dialog-form" onSubmit={authorize}>
            {panel === 'register' ? (
              <label>
                メールアドレス
                <Input
                  className="field"
                  type="email"
                  name="email"
                  autoComplete="email"
                  required
                  maxLength={254}
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="you@example.com"
                />
              </label>
            ) : (
              <p>このサービスに登録済みのパスキーを選択してください。</p>
            )}
            {panel === 'register' && (
              <p>
                現在はメール確認をテスト用に模擬しています。確認メールは送信されません。
              </p>
            )}
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            <Button className="button primary" type="submit" isDisabled={busy}>
              <Fingerprint size={18} />
              {busy
                ? '確認中…'
                : panel === 'register'
                  ? 'パスキーを登録'
                  : 'パスキーで続ける'}
            </Button>
            <Button
              className="text-button"
              isDisabled={busy}
              onPress={() => show(panel === 'login' ? 'register' : 'login')}
            >
              {panel === 'login'
                ? 'アカウントを作成する'
                : 'すでに登録済みの方はこちら'}
            </Button>
          </form>
        </Modal>
      )}
      {panel === 'create' && (
        <Modal title="案件を登録" close={close}>
          <form className="dialog-form" onSubmit={submitProject}>
            <label>
              案件名
              <Input className="field" name="title" maxLength={100} required />
            </label>
            <label>
              概要
              <textarea
                className="field"
                name="description"
                rows={4}
                maxLength={3000}
                required
              />
            </label>
            <label>
              カテゴリ
              <select className="field" name="category" required>
                {categories.map((item) => (
                  <option key={item}>{item}</option>
                ))}
              </select>
            </label>
            <div className="field-pair">
              <label>
                予算（円）
                <Input
                  className="field"
                  type="number"
                  name="budget"
                  min={1}
                  max={Number.MAX_SAFE_INTEGER}
                  step={1}
                  required
                />
              </label>
              <label>
                希望納期
                <Input className="field" type="date" name="deadline" required />
              </label>
            </div>
            <p>案件名・概要・予算・希望納期は公開されます。</p>
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            <Button className="button primary" type="submit" isDisabled={busy}>
              {busy ? '登録中…' : '案件を公開'}
              <ArrowRight size={17} />
            </Button>
          </form>
        </Modal>
      )}
      {panel === 'detail' && selected && (
        <Modal title={selected.title} close={close}>
          <div className="detail">
            <span className="card-status">
              {selected.sample ? 'サンプル' : '公開中'}
            </span>
            <p>{selected.description}</p>
            <div className="detail-meta">
              <span>
                <strong>{yen.format(selected.budget)}</strong> 予算
              </span>
              <span>
                <CalendarDays size={17} />
                {selected.deadline} 希望納期
              </span>
            </div>
          </div>
        </Modal>
      )}
      {panel === 'guide' && (
        <Modal title="VibeForgeの使い方" close={close}>
          <ol className="guide">
            {guide.map(([title, copy]) => (
              <li key={title}>
                <h3>{title}</h3>
                <p>{copy}</p>
              </li>
            ))}
          </ol>
          <Button className="button primary" onPress={create}>
            <Plus size={17} />
            案件を登録
          </Button>
        </Modal>
      )}
    </MotionConfig>
  )
}
