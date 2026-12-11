import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { FieldInfo } from "../content/extract";
import type { LinkInfo, PageBlock, PageModel } from "../content/pageModel";
import {
  clickControl,
  getInitialFieldState,
  isControlChecked,
  syncCheckable,
  updateControlValue,
  type ActionResult,
} from "../overlay/actions";
import { observePageResponse } from "../overlay/observeResponse";
import { requestAiPlan, type PlanResult } from "../overlay/layout";
import { isButton, isSubmitButton } from "../overlay/pickForm";
import {
  buildDefaultPlan,
  checkPlanCoverage,
  validatePlan,
  type LayoutPlan,
  type LayoutSectionPlan,
} from "./plan";

interface Props {
  model: PageModel;
  plan: LayoutPlan;
  registry: Map<string, Element>;
  visible: boolean;
  onToggleVisible: (nextVisible: boolean) => void;
  onSwitchToForm?: () => void;
  onImprovePlan?: (model: PageModel) => Promise<PlanResult>;
}

const MAX_NAV_ITEMS = 8;

function collectLinks(blocks: PageBlock[]): LinkInfo[] {
  return blocks.flatMap((b) => [
    ...(b.links ?? []),
    ...(b.children ? collectLinks(b.children) : []),
  ]);
}

function hasExactRenderedCoverage(shellEl: HTMLElement, model: PageModel): boolean {
  const expectedCounts = new Map<string, number>();
  const addExpected = (raw: string | undefined) => {
    const text = (raw ?? "").trim();
    if (!text) return;
    expectedCounts.set(text, (expectedCounts.get(text) ?? 0) + 1);
  };

  for (const b of model.blocks) {
    if (b.type === "text" || b.type === "notice" || b.type === "heading") {
      addExpected(b.text);
    } else if (b.type === "list") {
      for (const item of b.items ?? []) addExpected(item);
      if (!b.items?.length) {
        for (const link of b.links ?? []) addExpected(link.label);
      }
    } else if (b.type === "nav") {
      for (const link of b.links ?? []) addExpected(link.label);
    }
  }

  const renderedNodes = shellEl.querySelectorAll(
    ".nav-link, .hero h1, .hero-intro, .notice-strip p, .card-title, .card-desc, .section-heading, .content-card h2, .content-card p, .content-card li",
  );
  const actualCounts = new Map<string, number>();
  renderedNodes.forEach((node) => {
    // For content-card p with inline links, count the full paragraph text
    const text = (node.textContent ?? "").trim();
    if (!text) return;
    actualCounts.set(text, (actualCounts.get(text) ?? 0) + 1);
  });

  for (const [text, expected] of expectedCounts) {
    if ((actualCounts.get(text) ?? 0) !== expected) {
      return false;
    }
  }
  return true;
}

function getRadioLegend(registry: Map<string, Element>, radioField: FieldInfo): string {
  const el = registry.get(radioField.id);
  const legend = el?.closest("fieldset")?.querySelector("legend")?.textContent?.trim();
  return legend || "Choose one";
}

function FormBlock({
  fields,
  registry,
  onStatus,
}: {
  fields: FieldInfo[];
  registry: Map<string, Element>;
  onStatus: (message: string | null) => void;
}) {
  const [pageResponse, setPageResponse] = useState<string[]>([]);
  const checkableRefs = useRef(new Map<string, HTMLInputElement>());
  const stopObserverRef = useRef<(() => void) | null>(null);

  useEffect(() => () => stopObserverRef.current?.(), []);

  const registerCheckable = (id: string, node: HTMLInputElement | null) => {
    if (node) checkableRefs.current.set(id, node);
    else checkableRefs.current.delete(id);
  };

  const resyncCheckables = () => {
    for (const [id, overlayInput] of checkableRefs.current) {
      const actual = isControlChecked(registry, id);
      if (typeof actual === "boolean") overlayInput.checked = actual;
    }
  };

  const handleAction = (result: ActionResult) => {
    onStatus(result.ok ? null : result.message);
  };

  const clickOriginalButton = (field: FieldInfo) => {
    const submitting = isSubmitButton(field);
    if (submitting) {
      stopObserverRef.current?.();
      stopObserverRef.current = null;
      setPageResponse([]);
      if (typeof document !== "undefined" && document.body) {
        stopObserverRef.current = observePageResponse(document.body, (items) => {
          setPageResponse(items);
        });
      }
    }
    const result = clickControl(registry, field.id);
    if (submitting && !result.ok) {
      stopObserverRef.current?.();
      stopObserverRef.current = null;
    }
    resyncCheckables();
    handleAction(result);
  };

  const submitField = fields.find(isSubmitButton);
  const handleEnterSubmit = () => {
    if (submitField) clickOriginalButton(submitField);
  };

  const renderField = (field: FieldInfo) => {
    if (isButton(field)) {
      return (
        <button
          key={field.id}
          type="button"
          className={isSubmitButton(field) ? "btn-primary" : undefined}
          disabled={field.disabled}
          onClick={() => clickOriginalButton(field)}
        >
          {field.label || "Button"}
        </button>
      );
    }

    const initial = getInitialFieldState(registry, field);
    if (initial.unsupported) {
      return (
        <label key={field.id} htmlFor={field.id} className="field">
          <span>{field.label || "Unlabelled field"}</span>
          <input id={field.id} type="file" disabled />
          <span>File inputs are not supported.</span>
        </label>
      );
    }

    const isCheckable =
      field.tag === "input" && (field.type === "checkbox" || field.type === "radio");

    if (isCheckable) {
      return (
        <label key={field.id} htmlFor={field.id} className="checkable">
          <input
            ref={(node) => registerCheckable(field.id, node)}
            id={field.id}
            type={field.type}
            name={initial.radioName}
            required={field.required}
            disabled={field.disabled}
            defaultChecked={initial.defaultChecked}
            onChange={(e) => {
              const result = syncCheckable(registry, field.id, e.currentTarget.checked);
              if (!result.ok && isControlChecked(registry, field.id) === undefined) {
                e.currentTarget.checked = !e.currentTarget.checked;
              }
              resyncCheckables();
              handleAction(result);
            }}
          />
          <span>
            {field.label || "Unlabelled field"}
            {field.required ? " *" : ""}
          </span>
        </label>
      );
    }

    const common = {
      id: field.id,
      required: field.required,
      disabled: field.disabled,
      defaultValue: initial.defaultValue,
      onChange: (
        e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>,
      ) => handleAction(updateControlValue(registry, field.id, e.currentTarget.value)),
    };

    return (
      <label key={field.id} htmlFor={field.id} className="field">
        <span>
          {field.label || "Unlabelled field"}
          {field.required ? " *" : ""}
        </span>
        {field.tag === "select" ? (
          <select {...common}>
            {field.options?.map((opt, i) => (
              <option key={i}>{opt}</option>
            ))}
          </select>
        ) : field.tag === "textarea" ? (
          <textarea {...common} readOnly={field.readOnly} />
        ) : (
          <input
            {...common}
            type={field.type}
            readOnly={field.readOnly}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleEnterSubmit();
              }
            }}
          />
        )}
      </label>
    );
  };

  // Group consecutive radio buttons with the same radioName into a <fieldset>
  const groupedElements: React.ReactNode[] = [];
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i];
    if (field.tag === "input" && field.type === "radio") {
      const radioName = getInitialFieldState(registry, field).radioName;
      const group: FieldInfo[] = [field];
      while (
        i + 1 < fields.length &&
        fields[i + 1].tag === "input" &&
        fields[i + 1].type === "radio" &&
        getInitialFieldState(registry, fields[i + 1]).radioName === radioName
      ) {
        group.push(fields[++i]);
      }
      groupedElements.push(
        <fieldset key={`radio-${group[0].id}`} className="radio-group">
          <legend>{getRadioLegend(registry, group[0])}</legend>
          {group.map(renderField)}
        </fieldset>,
      );
    } else {
      groupedElements.push(renderField(field));
    }
  }

  return (
    <section className="form-card" aria-label="Form">
      <form onSubmit={(e) => e.preventDefault()}>{groupedElements}</form>
      {pageResponse.length > 0 && (
        <section className="response-box" role="status" aria-label="Response from the page">
          <h3>Response from the page</h3>
          <ul>
            {pageResponse.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}

export function Redesign({
  model,
  plan,
  registry,
  visible,
  onToggleVisible,
  onSwitchToForm,
  onImprovePlan = requestAiPlan,
}: Props) {
  const [fontScale, setFontScale] = useState(1);
  const [highContrast, setHighContrast] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [aiPlan, setAiPlan] = useState<LayoutPlan | null>(null);
  const [improving, setImproving] = useState(false);
  const improvingRef = useRef(false);
  const shellRef = useRef<HTMLDivElement | null>(null);

  const rawPlan = aiPlan ?? plan;
  const coverage = checkPlanCoverage(rawPlan, model);
  const activePlan: LayoutPlan = coverage.ok
    ? rawPlan
    : {
        ...rawPlan,
        sections: [
          ...rawPlan.sections,
          ...buildDefaultPlan({
            ...model,
            blocks: model.blocks.filter((b) => coverage.missingIds.includes(b.id)),
          }).sections,
        ],
      };

  const template = activePlan.template ?? "single";
  const density = activePlan.density ?? "comfortable";
  const blockById = new Map(model.blocks.map((b) => [b.id, b]));
  const linkById = new Map(collectLinks(model.blocks).map((l) => [l.id, l]));
  const primaryLinks = (activePlan.primaryLinkIds ?? [])
    .map((id) => linkById.get(id))
    .filter((l): l is LinkInfo => Boolean(l));

  const handleImprovePlanClick = async () => {
    if (improvingRef.current) return;
    improvingRef.current = true;
    setImproving(true);
    setStatus(null);
    const result = await onImprovePlan(model);
    improvingRef.current = false;
    setImproving(false);
    if (result.ok) {
      const valid = validatePlan(result.plan, model);
      if (valid) {
        console.log("[MorphWeb] applied plan:", {
          template: valid.template ?? "single",
          density: valid.density ?? "comfortable",
          sections: valid.sections.map((s) => ({
            component: s.component,
            blockIds: s.blockIds,
            placement: s.placement ?? "main",
          })),
        });
        setAiPlan(valid);
        return;
      }
      setStatus("Received an invalid layout plan from AI.");
      return;
    }
    setStatus(result.message);
  };

  const handleLinkClick = (e: React.MouseEvent, linkId: string) => {
    e.preventDefault();
    const res = clickControl(registry, linkId);
    setStatus(res.ok ? null : res.message);
  };

  const topbarSections = activePlan.sections.filter((s) => s.component === "topbar");
  const bodySections = activePlan.sections.filter(
    (s) => s.component !== "topbar" && s.component !== "footer",
  );
  const footerSections = activePlan.sections.filter((s) => s.component === "footer");
  const mainSections =
    template === "withSidebar"
      ? bodySections.filter((s) => s.placement !== "side")
      : bodySections;
  const sideSections =
    template === "withSidebar"
      ? bodySections.filter((s) => s.placement === "side")
      : [];

  const topbarBlocks = topbarSections.flatMap((s) =>
    s.blockIds.map((id) => blockById.get(id)).filter((b): b is PageBlock => Boolean(b)),
  );
  const headerBlock = topbarBlocks.find((b) => b.type === "header");
  const navLinks = collectLinks(topbarBlocks.filter((b) => b.type === "nav"));
  const primaryNavLinks = navLinks.slice(0, MAX_NAV_ITEMS);
  const extraNavLinks = navLinks.slice(MAX_NAV_ITEMS);

  // Hero intro is always the first text block after the hero heading in ORIGINAL page order
  const heroSection = bodySections.find((s) => s.component === "hero");
  let consumedIntroId: string | null = null;
  let introBlock: PageBlock | undefined;
  if (heroSection && heroSection.blockIds[0]) {
    const heroModelIdx = model.blocks.findIndex((b) => b.id === heroSection.blockIds[0]);
    if (heroModelIdx !== -1) {
      const candidate = model.blocks.slice(heroModelIdx + 1).find((b) => b.type === "text");
      if (candidate) {
        introBlock = candidate;
        consumedIntroId = candidate.id;
      }
    }
  }

  useLayoutEffect(() => {
    if (!aiPlan || !shellRef.current) return;
    if (!hasExactRenderedCoverage(shellRef.current, model)) {
      console.warn("[MorphWeb] plan fallback: coverage");
      setAiPlan(null);
    }
  }, [aiPlan, model]);

  return (
    <>
      <div
        ref={shellRef}
        className="mw-shell"
        hidden={!visible}
        data-template={template}
        data-density={density}
        data-contrast={highContrast ? "high" : undefined}
        style={{ ["--font-scale" as string]: String(fontScale) }}
      >
        <a className="skip-link" href="#mw-main">
          Skip to content
        </a>

        <header className="topbar" role="banner">
          <div className="topbar-inner">
            <div className="topbar-row">
              <div className="portal-brand">
                <span className="site-title">
                  {headerBlock?.text || model.title || "Untitled page"}
                </span>
                {headerBlock?.subtitle && (
                  <span className="site-subtitle">{headerBlock.subtitle}</span>
                )}
              </div>
              <div className="toolbar-wrap">
                <div className="toolbar" role="toolbar" aria-label="Display controls">
                  <span className="brand-tag">MorphWeb</span>
                  <div className="layout-group">
                    {aiPlan && <span className="ai-badge">AI layout</span>}
                    <button
                      type="button"
                      disabled={improving}
                      onClick={handleImprovePlanClick}
                    >
                      {improving ? "Improving..." : "Improve layout with AI"}
                    </button>
                    {aiPlan && (
                      <button type="button" onClick={() => setAiPlan(null)}>
                        Use default layout
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    aria-label="Decrease text size"
                    onClick={() => setFontScale((s) => Math.max(0.85, Number((s - 0.1).toFixed(2))))}
                  >
                    A-
                  </button>
                  <button
                    type="button"
                    aria-label="Increase text size"
                    onClick={() => setFontScale((s) => Math.min(1.4, Number((s + 0.1).toFixed(2))))}
                  >
                    A+
                  </button>
                  <button
                    type="button"
                    aria-pressed={highContrast}
                    onClick={() => setHighContrast((c) => !c)}
                  >
                    High contrast
                  </button>
                  {onSwitchToForm && (
                    <button type="button" onClick={onSwitchToForm}>
                      Form view
                    </button>
                  )}
                  <button type="button" onClick={() => onToggleVisible(false)}>
                    Show original
                  </button>
                </div>
                <div className="toolbar-note">Sends menu labels and headings, not page text.</div>
              </div>
            </div>

            {primaryNavLinks.length > 0 && (
              <nav aria-label="Primary navigation" className="nav-row">
                <ul className="nav-list">
                  {primaryNavLinks.map((link) => (
                    <li key={link.id}>
                      <a
                        className="nav-link"
                        href={link.href}
                        onClick={(e) => handleLinkClick(e, link.id)}
                      >
                        {link.label}
                      </a>
                    </li>
                  ))}
                </ul>
                {extraNavLinks.length > 0 && (
                  <details className="nav-more">
                    <summary>More ({extraNavLinks.length})</summary>
                    <div className="nav-more-menu">
                      {extraNavLinks.map((link) => (
                        <a
                          key={link.id}
                          className="nav-link"
                          href={link.href}
                          onClick={(e) => handleLinkClick(e, link.id)}
                        >
                          {link.label}
                        </a>
                      ))}
                    </div>
                  </details>
                )}
              </nav>
            )}
          </div>
        </header>

        <main
          id="mw-main"
          tabIndex={-1}
          className={
            template === "withSidebar" && sideSections.length > 0
              ? "container layout-with-sidebar"
              : template === "dashboard"
                ? "container layout-dashboard"
                : "container"
          }
        >
          {status && (
            <div className="status-banner">
              <span role="status">{status}</span>
              <button
                type="button"
                aria-label="Dismiss message"
                onClick={() => setStatus(null)}
              >
                ×
              </button>
            </div>
          )}

          {(() => {
            const renderSection = (sec: LayoutSectionPlan, idx: number) => {
            const blocks = sec.blockIds
              .filter((id) => id !== consumedIntroId)
              .map((id) => blockById.get(id))
              .filter((b): b is PageBlock => Boolean(b));
            if (!blocks.length) return null;

            if (sec.component === "hero") {
              const heroLinks = primaryLinks.length > 0 ? primaryLinks : introBlock?.links ?? [];
              return (
                <section key={idx} className="hero" data-variant={sec.variant}>
                  <h1>{blocks[0].text || model.title}</h1>
                  {introBlock?.text && <p className="hero-intro">{introBlock.text}</p>}
                  {heroLinks.length > 0 && (
                    <div className="hero-actions">
                      {heroLinks.map((link) => (
                        <a
                          key={link.id}
                          className="hero-btn"
                          href={link.href}
                          onClick={(e) => handleLinkClick(e, link.id)}
                        >
                          {link.label}
                        </a>
                      ))}
                    </div>
                  )}
                </section>
              );
            }

            if (sec.component === "noticeStrip") {
              const combined = blocks.map((b) => b.text ?? "").join(" ");
              const isUrgent = /\b(urgent|alert|warning|deadline|closes)\b/i.test(combined);
              const labelText = isUrgent ? "Urgent Notice" : "Notice";
              const alreadyLabeled = isUrgent
                ? /^urgent\s+notice\b/i.test(combined)
                : /^notice\b/i.test(combined);
              return (
                <section
                  key={idx}
                  className={`notice-strip${isUrgent ? " notice-urgent" : ""}`}
                  aria-label="Notices"
                >
                  {!alreadyLabeled && <span className="notice-label">{labelText}</span>}
                  {blocks.map((b) => (
                    <p key={b.id}>{b.text}</p>
                  ))}
                </section>
              );
            }

            if (sec.component === "cardGrid") {
              const sectionHeading = blocks.find((b) => b.type === "heading");
              const cards = blocks
                .filter((b) => b.type !== "heading")
                .flatMap((b) =>
                  (b.links ?? []).map((link, i) => ({
                    link,
                    detail: b.items?.[i],
                  })),
                );
              return (
                <section
                  key={idx}
                  className="card-section"
                  data-variant={sec.variant}
                  aria-label={sectionHeading?.text || "Links"}
                >
                  {sectionHeading?.text && <h2 className="section-heading">{sectionHeading.text}</h2>}
                  <div className="card-grid" data-variant={sec.variant}>
                    {cards.map(({ link, detail }) => (
                      <a
                        key={link.id}
                        className="service-card"
                        href={link.href}
                        onClick={(e) => handleLinkClick(e, link.id)}
                      >
                        <span className="card-avatar" aria-hidden="true">
                          {link.label.charAt(0).toUpperCase()}
                        </span>
                        <span className="card-body">
                          <span className="card-title">{link.label}</span>
                          {detail && detail !== link.label && (
                            <span className="card-desc">{detail}</span>
                          )}
                        </span>
                        <span className="card-arrow" aria-hidden="true">
                          →
                        </span>
                      </a>
                    ))}
                  </div>
                </section>
              );
            }

            if (sec.component === "dataTable") {
              const sectionHeading = blocks.find((b) => b.type === "heading");
              return blocks
                .filter((b) => b.type !== "heading")
                .map((b) => (
                  <section key={b.id} className="table-card" aria-label={sectionHeading?.text || "Data table"}>
                    {sectionHeading?.text && <h2 className="section-heading">{sectionHeading.text}</h2>}
                    <div className="table-scroll">
                      <table>
                        {b.headers && b.headers.length > 0 && (
                          <thead>
                            <tr>
                              {b.headers.map((h, i) => (
                                <th key={i} scope="col">
                                  {h}
                                </th>
                              ))}
                            </tr>
                          </thead>
                        )}
                        <tbody>
                          {(b.rows ?? []).map((row, rIdx) => (
                            <tr key={rIdx}>
                              {row.map((cell, cIdx) => (
                                <td key={cIdx}>{cell}</td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>
                ));
            }

            if (sec.component === "formCard") {
              const sectionHeading = blocks.find((b) => b.type === "heading");
              return blocks
                .filter((b) => b.type !== "heading")
                .map((b) => (
                  <div key={b.id}>
                    {sectionHeading?.text && <h2 className="section-heading">{sectionHeading.text}</h2>}
                    <FormBlock fields={b.fields ?? []} registry={registry} onStatus={setStatus} />
                  </div>
                ));
            }

            if (sec.component === "accordion") {
              return (
                <details key={idx} className="accordion">
                  <summary>More from this page</summary>
                  {blocks.map((b) => (
                    <p key={b.id}>{b.text || b.type}</p>
                  ))}
                </details>
              );
            }

            return (
              <section key={idx} className="content-card">
                {blocks.map((b) => {
                  if (b.type === "heading") {
                    return <h2 key={b.id}>{b.text}</h2>;
                  }
                  if (b.type === "list") {
                    return (
                      <ul key={b.id}>
                        {(b.items ?? []).map((item, i) => (
                          <li key={i}>{item}</li>
                        ))}
                      </ul>
                    );
                  }
                  return (
                    <p key={b.id}>
                      {b.text}
                      {b.links?.map((link) => (
                        <span key={link.id}>
                          {" "}
                          <a href={link.href} onClick={(e) => handleLinkClick(e, link.id)}>
                            {link.label}
                          </a>
                        </span>
                      ))}
                    </p>
                  );
                })}
              </section>
            );
            };

            if (template === "withSidebar" && sideSections.length > 0) {
              return (
                <>
                  <div className="main-col">{mainSections.map(renderSection)}</div>
                  <aside className="side-col" aria-label="Sidebar">
                    {sideSections.map(renderSection)}
                  </aside>
                </>
              );
            }
            return bodySections.map(renderSection);
          })()}
        </main>

        {footerSections.length > 0 && (
          <footer className="footer" role="contentinfo">
            {footerSections
              .flatMap((s) =>
                s.blockIds.map((id) => blockById.get(id)).filter((b): b is PageBlock => Boolean(b)),
              )
              .map((b) => (
                <p key={b.id}>{b.text}</p>
              ))}
          </footer>
        )}
      </div>

      {!visible && (
        <button
          type="button"
          className="restore-fab"
          onClick={() => onToggleVisible(true)}
        >
          MorphWeb view
        </button>
      )}
    </>
  );
}
