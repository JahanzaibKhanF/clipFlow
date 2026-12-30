import { cn } from "@/utils/cn";

/**
 * InspectorCard — the titled, self-scrolling card that wraps one editable
 * thing (a clip, an image, a blur, a text layer) in the right-hand
 * inspector. Extracted from the `panel` / `panelHeader` / `panelBody`
 * string constants that lived only inside PropertiesPanel.
 */
export default function InspectorCard({
  icon,
  accent = "signal",
  title,
  children,
}: {
  icon?: React.ReactNode;
  /** tailwind color token for the icon chip tint */
  accent?: "signal" | "scrub" | "success" | "danger";
  title: React.ReactNode;
  children: React.ReactNode;
}) {
  const accentCls: Record<string, string> = {
    signal: "text-signal",
    scrub: "text-signal",
    success: "text-success",
    danger: "text-danger",
  };

  return (
    <div className="bg-studio-raised rounded-xl overflow-hidden flex flex-col">
      <div className="flex items-center gap-2 px-3.5 pt-3 flex-shrink-0">
        {icon && (
          <div
            className={cn(
              "w-6 h-6 rounded-md flex items-center justify-center flex-shrink-0",
              accentCls[accent]
            )}
          >
            {icon}
          </div>
        )}
        <span className="text-title font-semibold text-ink-primary truncate flex-1">{title}</span>
      </div>
      <div className="p-3.5 flex flex-col gap-3 overflow-y-auto scrollbar-thin max-h-[46vh]">
        {children}
      </div>
    </div>
  );
}
