/*
 * Stroke icons for the settings sidebar (card W13 R44; item set of card U1 /
 * specs/web/SPEC.md R72). Drawn for this project — web does not depend on
 * lucide-react (same rationale and geometry contract as src/nav/icons.tsx):
 * 24x24 viewBox, currentColor stroke, fill none, round joins, no text; colors
 * are never set here — the item's text color drives the stroke, and the
 * sidebar's CSS sizes the svg to 16px. Glyph shapes follow the icons Cherry
 * Studio shows for the same entries (UserRound / Bot / FileBox / Wrench /
 * AudioLines / Archive / Activity / Radio / MonitorSmartphone /
 * PictureInPicture2 / TextCursorInput / HardDrive …), redrawn by hand. One
 * glyph per settings section; the map is keyed by the SettingsIconName table
 * in sections.ts so a section can never lose its icon silently
 * (SettingsPage.test.tsx E155 pins the pairing).
 */
import type { ComponentType, ReactNode } from 'react'
import type { SettingsIconName } from './sections.js'

function SettingsGlyph({ children }: { children: ReactNode }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  )
}

/** Person — profile (Cherry UserRound). */
function PersonIcon() {
  return (
    <SettingsGlyph>
      <circle cx="12" cy="8" r="3.6" />
      <path d="M5.4 19.8a6.6 6.6 0 0 1 13.2 0" />
    </SettingsGlyph>
  )
}

/** Cloud — model providers (Cherry Cloud). */
function CloudIcon() {
  return (
    <SettingsGlyph>
      <path d="M6.5 18.5a4 4 0 0 1-.26-8 6 6 0 0 1 11.66-1.4 3.9 3.9 0 0 1-.3 9.4H6.5Z" />
    </SettingsGlyph>
  )
}

/** Sliders — the 默认模型 page (card U3, R79; Cherry's equalizer metaphor). */
function ModelSlidersIcon() {
  return (
    <SettingsGlyph>
      <path d="M4 7h9" />
      <path d="M19 7h1" />
      <circle cx="16" cy="7" r="2" />
      <path d="M4 17h1" />
      <path d="M11 17h9" />
      <circle cx="8" cy="17" r="2" />
    </SettingsGlyph>
  )
}

/** Robot head — agent services (Cherry Bot; the row carries the Beta badge). */
function BotIcon() {
  return (
    <SettingsGlyph>
      <rect x="4.6" y="8.2" width="14.8" height="10.6" rx="2.4" />
      <path d="M12 8.2V5.4" />
      <circle cx="12" cy="4" r="1.1" />
      <path d="M9 13.2h.01M15 13.2h.01" />
      <path d="M9.6 16.2h4.8" />
    </SettingsGlyph>
  )
}

/** Lidded box — local models (Cherry FileBox). */
function FileBoxIcon() {
  return (
    <SettingsGlyph>
      <path d="M3.6 8.4h16.8V6a1.4 1.4 0 0 0-1.4-1.4H5a1.4 1.4 0 0 0-1.4 1.4Z" />
      <path d="M4.6 8.4v10.1a1.4 1.4 0 0 0 1.4 1.4h12a1.4 1.4 0 0 0 1.4-1.4V8.4" />
      <path d="M10 12.2h4" />
    </SettingsGlyph>
  )
}

/** Broadcast tower — the unified gateway (Cherry GatewayIcon metaphor). */
function GatewayIcon() {
  return (
    <SettingsGlyph>
      <circle cx="12" cy="11.4" r="1.5" />
      <path d="M12 12.9v7.4" />
      <path d="M7.6 16.9a6.4 6.4 0 0 1 0-11" />
      <path d="M16.4 5.9a6.4 6.4 0 0 1 0 11" />
      <path d="M4.8 19.7a10.4 10.4 0 0 1 0-16.6" />
      <path d="M19.2 3.1a10.4 10.4 0 0 1 0 16.6" />
    </SettingsGlyph>
  )
}

/** Paperclip — MCP servers (Cherry marks MCP with its logo; clip-like mark). */
function PaperclipIcon() {
  return (
    <SettingsGlyph>
      <path d="M20.6 11.3l-8.2 8.2a5.3 5.3 0 0 1-7.5-7.5l8.2-8.2a3.5 3.5 0 0 1 5 5l-8.3 8.2a1.75 1.75 0 0 1-2.5-2.5l7.8-7.8" />
    </SettingsGlyph>
  )
}

/** Toolbox — skills (Cherry ToolCase). */
function ToolboxIcon() {
  return (
    <SettingsGlyph>
      <path d="M4.4 10.7h15.2a1.6 1.6 0 0 1 1.6 1.6v5.9a1.6 1.6 0 0 1-1.6 1.6H4.4a1.6 1.6 0 0 1-1.6-1.6v-5.9a1.6 1.6 0 0 1 1.6-1.6Z" />
      <path d="M8.8 10.7V9a2.1 2.1 0 0 1 2.1-2.1h2.2A2.1 2.1 0 0 1 15.2 9v1.7" />
      <path d="M2.8 14.9h18.4" />
    </SettingsGlyph>
  )
}

/** Wrench — built-in tools (Cherry Wrench). */
function WrenchIcon() {
  return (
    <SettingsGlyph>
      <path d="M14.6 6.2a1.1 1.1 0 0 0 0 1.6l1.6 1.6a1.1 1.1 0 0 0 1.6 0l3.4-3.4a6 6 0 0 1-7.9 7.9l-6.6 6.6a2.1 2.1 0 0 1-3-3l6.6-6.6a6 6 0 0 1 7.9-7.9Z" />
    </SettingsGlyph>
  )
}

/** Shield — permissions and sandbox. */
function ShieldIcon() {
  return (
    <SettingsGlyph>
      <path d="M12 3.3 5.2 5.9v5.3c0 4.5 2.9 7.6 6.8 9.5 3.9-1.9 6.8-5 6.8-9.5V5.9Z" />
    </SettingsGlyph>
  )
}

/** Magnifier — web search. */
function SearchIcon() {
  return (
    <SettingsGlyph>
      <circle cx="11" cy="11" r="6.4" />
      <path d="m15.8 15.8 4.5 4.5" />
    </SettingsGlyph>
  )
}

/** Horizontal sliders — general settings (Cherry Settings2). */
function SlidersIcon() {
  return (
    <SettingsGlyph>
      <path d="M4 7.8h9" />
      <circle cx="15.4" cy="7.8" r="2.4" />
      <path d="M17.8 7.8H20" />
      <path d="M4 16.2h2.6" />
      <circle cx="9.2" cy="16.2" r="2.4" />
      <path d="M11.6 16.2H20" />
    </SettingsGlyph>
  )
}

/** Palette — appearance. */
function PaletteIcon() {
  return (
    <SettingsGlyph>
      <path d="M12.2 3.6a8.4 8.4 0 1 0 .2 16.8c1.4 0 2.1-.8 2.1-1.8 0-1.4-1.3-1.9-1.3-3.1 0-1.1.9-1.8 2.2-1.8h1.7a3.6 3.6 0 0 0 3.6-3.6c0-3.7-3.8-6.5-8.5-6.5Z" />
      <circle cx="7.6" cy="10.6" r="1.1" />
      <circle cx="10.4" cy="7.2" r="1.1" />
      <circle cx="14.2" cy="7.4" r="1.1" />
      <circle cx="7.3" cy="14.4" r="1.1" />
    </SettingsGlyph>
  )
}

/** Bell — notifications. */
function BellIcon() {
  return (
    <SettingsGlyph>
      <path d="M6.1 9.4a5.9 5.9 0 0 1 11.8 0c0 5.9 2.3 7.6 2.3 7.6H3.8s2.3-1.7 2.3-7.6Z" />
      <path d="M10.3 20.1a1.8 1.8 0 0 0 3.4 0" />
    </SettingsGlyph>
  )
}

/** Sound waves — voice (Cherry AudioLines). */
function AudioLinesIcon() {
  return (
    <SettingsGlyph>
      <path d="M4 9.5v5M8 6v12M12 3.5v17M16 7.5v9M20 10v4" />
    </SettingsGlyph>
  )
}

/** Hard drive — the data directory (Cherry HardDrive). */
function HardDriveIcon() {
  return (
    <SettingsGlyph>
      <path d="M4 12h16" />
      <path d="M4.6 12l1.3-5.4a1.6 1.6 0 0 1 1.6-1.2h9a1.6 1.6 0 0 1 1.6 1.2L19.4 12v5.4a1.6 1.6 0 0 1-1.6 1.6H6.2a1.6 1.6 0 0 1-1.6-1.6Z" />
      <path d="M7.6 15.7h.01M10.6 15.7h.01" />
    </SettingsGlyph>
  )
}

/** Lidded archive box — archive (Cherry Archive). */
function ArchiveBoxIcon() {
  return (
    <SettingsGlyph>
      <rect x="3.4" y="4" width="17.2" height="4.6" rx="1" />
      <path d="M5.4 8.6v9.4a1.6 1.6 0 0 0 1.6 1.6h10a1.6 1.6 0 0 0 1.6-1.6V8.6" />
      <path d="M10 12.6h4" />
    </SettingsGlyph>
  )
}

/** Pulse line — usage (Cherry Activity). */
function ActivityIcon() {
  return (
    <SettingsGlyph>
      <path d="M3 12h3.6l2.6-7 4.8 14 2.4-7H21" />
    </SettingsGlyph>
  )
}

/** Speech bubble — our chat behaviour settings. */
function ChatBubbleIcon() {
  return (
    <SettingsGlyph>
      <path d="M20.5 14.6a1.9 1.9 0 0 1-1.9 1.9H8.2l-4.7 3.6V6a1.9 1.9 0 0 1 1.9-1.9h13.2a1.9 1.9 0 0 1 1.9 1.9Z" />
    </SettingsGlyph>
  )
}

/** Broadcast mast — channels (Cherry Radio). */
function RadioIcon() {
  return (
    <SettingsGlyph>
      <path d="m8.6 20.6 3.4-7.2 3.4 7.2" />
      <circle cx="12" cy="11" r="1.5" />
      <path d="M7.4 7.6a6.5 6.5 0 0 1 9.2 0" />
      <path d="M4.6 4.8a10.5 10.5 0 0 1 14.8 0" />
    </SettingsGlyph>
  )
}

/** Monitor with a phone — device connections (Cherry MonitorSmartphone). */
function DevicesIcon() {
  return (
    <SettingsGlyph>
      <path d="M14 17.5H4.6a1.6 1.6 0 0 1-1.6-1.6V6.1a1.6 1.6 0 0 1 1.6-1.6h11.8a1.6 1.6 0 0 1 1.6 1.6v2.4" />
      <path d="M8 20.5h6" />
      <path d="M11 17.5v3" />
      <rect x="15.6" y="11.4" width="6" height="9.6" rx="1.4" />
      <path d="M18.2 18.6h.01" />
    </SettingsGlyph>
  )
}

/** Keyboard — shortcuts. */
function KeyboardIcon() {
  return (
    <SettingsGlyph>
      <path d="M3.5 6.5h17A1.5 1.5 0 0 1 22 8v8a1.5 1.5 0 0 1-1.5 1.5h-17A1.5 1.5 0 0 1 2 16V8a1.5 1.5 0 0 1 1.5-1.5Z" />
      <path d="M6 10h.01M9.4 10h.01M12.8 10h.01M16.2 10h.01M18.5 10h.01" />
      <path d="M8 13.5h8" />
    </SettingsGlyph>
  )
}

/** Floating panel — quick assistant (Cherry PictureInPicture2). */
function PictureInPictureIcon() {
  return (
    <SettingsGlyph>
      <rect x="3.4" y="4.4" width="17.2" height="15.2" rx="2" />
      <rect x="12" y="12" width="6" height="4.6" rx="1" />
    </SettingsGlyph>
  )
}

/** Text cursor in a field — the selection assistant (Cherry TextCursorInput). */
function TextCursorIcon() {
  return (
    <SettingsGlyph>
      <rect x="2.6" y="7.4" width="18.8" height="9.6" rx="1.8" />
      <path d="M7 10.2v4" />
      <path d="M5.8 10.2h2.4M5.8 14.2h2.4" />
    </SettingsGlyph>
  )
}

/** Notebook with a spine — logs. */
function LogsIcon() {
  return (
    <SettingsGlyph>
      <path d="M5.5 3.6h13a1 1 0 0 1 1 1v14.8a1 1 0 0 1-1 1h-13a1 1 0 0 1-1-1V4.6a1 1 0 0 1 1-1Z" />
      <path d="M8 3.6v16.8" />
      <path d="M11.5 8h4.5M11.5 12h4.5M11.5 16h2.8" />
    </SettingsGlyph>
  )
}

/** Circular arrows — updates. */
function UpdatesIcon() {
  return (
    <SettingsGlyph>
      <path d="M4.3 12a7.7 7.7 0 0 1 13.14-5.44L19.7 8.8" />
      <path d="M19.7 4.3v4.5h-4.5" />
      <path d="M19.7 12a7.7 7.7 0 0 1-13.14 5.44L4.3 15.2" />
      <path d="M4.3 19.7v-4.5h4.5" />
    </SettingsGlyph>
  )
}

/** Info circle — about. */
function AboutIcon() {
  return (
    <SettingsGlyph>
      <circle cx="12" cy="12" r="8.25" />
      <path d="M12 11v5" />
      <path d="M12 7.8h.01" />
    </SettingsGlyph>
  )
}

/** One glyph per settings section — keyed like the sections table. */
export const SETTINGS_ICONS: Record<SettingsIconName, ComponentType> = {
  profile: PersonIcon,
  providers: CloudIcon,
  defaultModel: ModelSlidersIcon,
  agentService: BotIcon,
  localModels: FileBoxIcon,
  apiGateway: GatewayIcon,
  mcp: PaperclipIcon,
  skills: ToolboxIcon,
  builtinTools: WrenchIcon,
  permissions: ShieldIcon,
  webSearch: SearchIcon,
  general: SlidersIcon,
  appearance: PaletteIcon,
  notifications: BellIcon,
  voice: AudioLinesIcon,
  dataUsage: HardDriveIcon,
  archive: ArchiveBoxIcon,
  usage: ActivityIcon,
  chat: ChatBubbleIcon,
  channels: RadioIcon,
  deviceConnections: DevicesIcon,
  shortcuts: KeyboardIcon,
  quickAssistant: PictureInPictureIcon,
  anticipateHelper: TextCursorIcon,
  logs: LogsIcon,
  updates: UpdatesIcon,
  about: AboutIcon,
}
