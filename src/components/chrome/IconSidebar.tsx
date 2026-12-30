"use client";
import {
  IoTextOutline,
  GoFileMedia,
  GoSun,
  TbTransitionRight,
  FiLayers,
  CgTemplate,
  Scissors,
  Wand2,
  Pipette,
  Shapes,
  PenTool,
  FolderOpen,
  Captions,
  Sparkles,
} from "@/utils/icons";

interface Tab {
  id: string;
  label: string;
  icon: React.ReactNode;
  badge?: string;
}

// Grouped by intent — Add (bring something in) · Apply (treat the selection)
// · Manage. "Recent" used to live only in the profile menu dropdown (the
// idea being "switching projects isn't an editing tool") — moved back onto
// the rail because that made it too easy to miss entirely while already
// inside a project; it's still reachable from the profile menu too.
const GROUPS: { cap: string; tabs: Tab[] }[] = [
  {
    cap: "Add",
    tabs: [
      { id: "ai", label: "AI Director", icon: <Sparkles size={20} /> },
      // Its routes answer in development only, so the button does not exist elsewhere.
      ...(process.env.NODE_ENV === "development" ? [{ id: "aianimate", label: "AI Animate", icon: <Wand2 size={20} /> }] : []),
      { id: "media", label: "Media", icon: <GoFileMedia size={20} /> },
      { id: "text", label: "Text", icon: <IoTextOutline size={20} /> },
      { id: "shapes", label: "Shapes", icon: <Shapes size={20} /> },
      { id: "brush", label: "Brush", icon: <PenTool size={20} /> },
      { id: "templates", label: "Templates", icon: <CgTemplate size={20} /> },
    ],
  },
  {
    cap: "Apply",
    tabs: [
      { id: "effects", label: "Effects", icon: <GoSun size={20} /> },
      {
        id: "transitions",
        label: "Transitions",
        icon: <TbTransitionRight size={20} />,
      },
      { id: "animations", label: "Animate", icon: <Wand2 size={20} /> },
      {
        id: "bgremove",
        label: "BG Remove",
        icon: <Scissors size={20} />,
        badge: "AI",
      },
      { id: "chromakey", label: "Chroma Key", icon: <Pipette size={20} /> },
      { id: "captions", label: "Captions", icon: <Captions size={20} />, badge: "AI" },
      { id: "enhance", label: "Enhance", icon: <Sparkles size={20} />, badge: "AI" },
    ],
  },
  {
    cap: "Manage",
    tabs: [
      { id: "layers", label: "Layers", icon: <FiLayers size={20} /> },
      { id: "recent", label: "Recent", icon: <FolderOpen size={20} /> },
    ],
  },
];

interface Props {
  activeTab: string;
  onTabChange: (t: string) => void;
}

export default function IconSidebar({ activeTab, onTabChange }: Props) {
  return (
    <div
      style={{ width: 92 }}
      className="flex-shrink-0 flex flex-col items-center py-2 overflow-y-auto scrollbar-thin bg-studio-surface border-r border-studio-border"
    >
      {GROUPS.map((group, gi) => (
        <div key={group.cap} className="flex flex-col items-center w-full">
          {gi > 0 && <span className="w-8 h-px bg-studio-border my-1.5" />}
          <span className="text-micro font-medium text-ink-faint mb-1 mt-1">
            {group.cap}
          </span>
          <div className="flex flex-col items-center gap-1">
            {group.tabs.map((t) => {
              const active = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  onClick={() => onTabChange(t.id)}
                  title={t.label}
                  aria-pressed={active}
                  className={`
                    group flex flex-col items-center justify-center gap-1
                    w-[80px] h-[52px] rounded-xl cursor-pointer
                    transition-[background,color,border-color,transform] duration-150 flex-shrink-0 relative
                    active:scale-95
                    ${
                      active
                        ? "bg-signal/15 text-signal"
                        : "bg-transparent text-ink-muted hover:bg-studio-hover hover:text-ink-primary"
                    }
                  `}
                >
                  <span className="relative">
                    {t.icon}
                    {t.badge && (
                      <span className="absolute -top-1.5 -right-2.5 text-[13px] font-black bg-signal text-signal-ink rounded-full px-1 py-px leading-tight">
                        {t.badge}
                      </span>
                    )}
                  </span>
                  <span className="text-[13px] font-bold leading-none">
                    {t.label}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
