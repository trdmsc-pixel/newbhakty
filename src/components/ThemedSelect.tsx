import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Check, ChevronDown } from "lucide-react";

type SelectItem =
  | { type: "option"; value: string; label: string; disabled?: boolean }
  | { type: "group"; label: string };

function flattenText(node: React.ReactNode): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(flattenText).join("");
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return flattenText(node.props.children);
  }
  return "";
}

function parseChildren(children: React.ReactNode): SelectItem[] {
  const items: SelectItem[] = [];
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement(child)) return;
    if (child.type === React.Fragment) {
      items.push(...parseChildren((child.props as { children?: React.ReactNode }).children));
      return;
    }
    if (child.type === "optgroup") {
      const props = child.props as React.OptgroupHTMLAttributes<HTMLOptGroupElement>;
      if (props.label) items.push({ type: "group", label: props.label });
      items.push(...parseChildren(props.children));
      return;
    }
    if (child.type === "option") {
      const props = child.props as React.OptionHTMLAttributes<HTMLOptionElement>;
      const label = flattenText(props.children).trim() || String(props.value ?? "");
      const value = props.value !== undefined ? String(props.value) : label;
      items.push({ type: "option", value, label, disabled: Boolean(props.disabled) });
    }
  });
  return items;
}

export type ThemedSelectProps = React.SelectHTMLAttributes<HTMLSelectElement>;

/**
 * Drop-in themed replacement for native `<select>` across Studio OS, Client Portal,
 * and the marketing site. Renders an animated, glassmorphic, glow/sheen popover menu
 * that inherits `.studio-os-root`, `.studio-os-dark`, and `.studio-os-aura` tokens.
 */
export const ThemedSelect: React.FC<ThemedSelectProps> = ({
  children,
  value,
  defaultValue,
  onChange,
  className = "",
  style,
  disabled,
  name,
  id,
  title,
  "aria-label": ariaLabel,
  ...rest
}) => {
  const autoId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();

  const items = useMemo(() => parseChildren(children), [children]);
  const options = useMemo(
    () => items.filter((it): it is Extract<SelectItem, { type: "option" }> => it.type === "option"),
    [items],
  );

  const [uncontrolled, setUncontrolled] = useState(() =>
    defaultValue !== undefined ? String(defaultValue) : options[0]?.value ?? "",
  );
  const currentValue = value !== undefined ? String(value) : uncontrolled;
  const selectedOption = options.find((o) => o.value === currentValue) || options[0];

  const [open, setOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const [pos, setPos] = useState<{
    top?: number;
    bottom?: number;
    left: number;
    minWidth: number;
    maxWidth: number;
    maxHeight: number;
    flipUp: boolean;
    themeClass: string;
  } | null>(null);

  const computePos = () => {
    const el = triggerRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    const flipUp = spaceBelow < 220 && spaceAbove > spaceBelow;
    const maxWidth = Math.min(340, window.innerWidth - 24);
    const minWidth = Math.min(maxWidth, Math.max(rect.width, 168));
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - minWidth - 12));
    const maxHeight = Math.max(140, Math.min(300, flipUp ? spaceAbove : spaceBelow));

    const root = el.closest(".studio-os-root");
    const themeClasses: string[] = [];
    if (root) {
      themeClasses.push("studio-os-root");
      if (root.classList.contains("studio-os-dark")) themeClasses.push("studio-os-dark");
      if (root.classList.contains("studio-os-aura")) themeClasses.push("studio-os-aura");
    }

    return {
      top: flipUp ? undefined : rect.bottom + 6,
      bottom: flipUp ? window.innerHeight - rect.top + 6 : undefined,
      left,
      minWidth,
      maxWidth,
      maxHeight,
      flipUp,
      themeClass: themeClasses.join(" "),
    };
  };

  const openMenu = () => {
    if (disabled) return;
    const nextPos = computePos();
    if (!nextPos) return;
    setPos(nextPos);
    const idx = Math.max(
      0,
      options.findIndex((o) => o.value === currentValue),
    );
    setActiveIdx(idx);
    setOpen(true);
  };

  const commit = (val: string) => {
    if (value === undefined) setUncontrolled(val);
    onChange?.({
      target: { value: val, name },
      currentTarget: { value: val, name },
    } as unknown as React.ChangeEvent<HTMLSelectElement>);
    setOpen(false);
    triggerRef.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onScroll = (e: Event) => {
      if (menuRef.current?.contains(e.target as Node)) return;
      const nextPos = computePos();
      if (nextPos) setPos(nextPos);
      else setOpen(false);
    };
    const onResize = () => setOpen(false);
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [open]);

  const onKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (!open) {
      if (e.key === "Enter" || e.key === " " || e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        openMenu();
      }
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIdx((i) => {
        for (let step = 1; step <= options.length; step++) {
          const next = (i + step) % options.length;
          if (!options[next]?.disabled) return next;
        }
        return i;
      });
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIdx((i) => {
        for (let step = 1; step <= options.length; step++) {
          const next = (i - step + options.length) % options.length;
          if (!options[next]?.disabled) return next;
        }
        return i;
      });
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      const opt = options[activeIdx];
      if (opt && !opt.disabled) commit(opt.value);
    }
  };

  // Strip native select padding overrides that were only meant for the OS arrow, while keeping layout classes intact.
  const triggerStyle: React.CSSProperties = {
    ...style,
    ...(open
      ? {
          boxShadow:
            "0 0 0 3px rgba(124, 92, 255, 0.22), 0 8px 22px -10px rgba(91, 63, 228, 0.45)",
        }
      : undefined),
  };

  let optionCursor = -1;

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        title={title}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={`${autoId}-listbox`}
        onClick={(e) => {
          e.stopPropagation();
          open ? setOpen(false) : openMenu();
        }}
        onKeyDown={onKeyDown}
        className={`relative overflow-hidden inline-flex items-center justify-between gap-2 text-left select-none sos-shimmer transition-shadow duration-200 ${className.replace(/\bpr-[678]\b/g, "pr-2.5")}`}
        style={triggerStyle}
        {...(rest as React.ButtonHTMLAttributes<HTMLButtonElement>)}
      >
        <span className="truncate relative z-[1]">{selectedOption?.label ?? "—"}</span>
        <ChevronDown
          className={`w-3.5 h-3.5 shrink-0 opacity-70 transition-transform duration-200 relative z-[1] ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>

      {typeof document !== "undefined" &&
        createPortal(
          <AnimatePresence>
            {open && pos && (
              <div
                className={pos.themeClass}
                style={{
                  position: "fixed",
                  top: pos.top,
                  bottom: pos.bottom,
                  left: pos.left,
                  minWidth: pos.minWidth,
                  maxWidth: pos.maxWidth,
                  zIndex: 9999,
                }}
                onClick={(e) => e.stopPropagation()}
              >
                <motion.div
                  ref={menuRef}
                  id={`${autoId}-listbox`}
                  role="listbox"
                  aria-label={ariaLabel}
                  initial={reduce ? { opacity: 0 } : { opacity: 0, y: pos.flipUp ? 8 : -8, scale: 0.96 }}
                  animate={reduce ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
                  exit={reduce ? { opacity: 0 } : { opacity: 0, y: pos.flipUp ? 6 : -6, scale: 0.97 }}
                  transition={{ type: "spring", stiffness: 480, damping: 32, mass: 0.7 }}
                  className="sos-select-menu relative overflow-hidden rounded-[18px] p-1.5"
                  style={{
                    background: "color-mix(in srgb, var(--sos-surface, #ffffff) 92%, transparent)",
                    border: "1px solid var(--sos-border, rgba(15, 17, 21, 0.1))",
                    color: "var(--sos-text-1, #14151a)",
                    backdropFilter: "blur(22px) saturate(170%)",
                    WebkitBackdropFilter: "blur(22px) saturate(170%)",
                    boxShadow:
                      "0 20px 50px -14px rgba(15, 17, 21, 0.28), 0 0 0 1px rgba(124, 92, 255, 0.14), 0 0 32px -12px rgba(124, 92, 255, 0.35)",
                  }}
                >
                  <span className="sos-select-sheen" aria-hidden="true" />
                  <div
                    className="relative z-[1] overflow-y-auto space-y-0.5 pr-0.5"
                    style={{ maxHeight: pos.maxHeight }}
                  >
                    {items.map((item, idx) => {
                      if (item.type === "group") {
                        return (
                          <div
                            key={`grp-${idx}`}
                            className="px-2.5 pt-2 pb-1 text-[10px] font-bold uppercase tracking-wider"
                            style={{ color: "var(--sos-text-3, #82848d)" }}
                          >
                            {item.label}
                          </div>
                        );
                      }
                      optionCursor += 1;
                      const optIdx = optionCursor;
                      const isSelected = item.value === currentValue;
                      const isActive = optIdx === activeIdx;
                      return (
                        <button
                          key={`${item.value}-${idx}`}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          disabled={item.disabled}
                          onMouseEnter={() => setActiveIdx(optIdx)}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (!item.disabled) commit(item.value);
                          }}
                          className="w-full flex items-center justify-between gap-2.5 px-3 py-2 rounded-[12px] text-[13px] font-medium text-left transition-all duration-150 disabled:opacity-40 disabled:cursor-not-allowed"
                          style={{
                            background: isSelected
                              ? "var(--sos-violet-soft, rgba(91, 63, 228, 0.12))"
                              : isActive
                                ? "var(--sos-surface-2, rgba(15, 17, 21, 0.05))"
                                : "transparent",
                            color: isSelected
                              ? "var(--sos-primary, #5b3fe4)"
                              : "var(--sos-text-1, #14151a)",
                            fontWeight: isSelected ? 600 : 500,
                          }}
                        >
                          <span className="truncate">{item.label}</span>
                          {isSelected && (
                            <Check
                              className="w-3.5 h-3.5 shrink-0"
                              style={{ color: "var(--sos-primary, #5b3fe4)" }}
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </motion.div>
              </div>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </>
  );
};
