import { useEffect, useRef, useState } from "react";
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
import { isButton, isSubmitButton } from "../overlay/pickForm";
import type { LayoutPlan } from "./plan";

interface Props {
  model: PageModel;
  plan: LayoutPlan;
  registry: Map<string, Element>;
  visible: boolean;
  onToggleVisible: (nextVisible: boolean) => void;
}

function collectLinks(blocks: PageBlock[]): LinkInfo[] {
  return blocks.flatMap((b) => [
    ...(b.links ?? []),
    ...(b.children ? collectLinks(b.children) : []),
  ]);
}

function collectTexts(blocks: PageBlock[]): string[] {
  return blocks.flatMap((b) => [
    ...(b.text ? [b.text] : []),
    ...(b.children ? collectTexts(b.children) : []),
  ]);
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

  return (
    <section className="form-card" aria-label="Form">
      <form onSubmit={(e) => e.preventDefault()}>
        {fields.map((field) => {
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
        })}
      </form>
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

export function Redesign({ model, plan, registry, visible, onToggleVisible }: Props) {
  const [fontScale, setFontScale] = useState(1);
  const [highContrast, setHighContrast] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  const blockById = new Map(model.blocks.map((b) => [b.id, b]));

  const handleLinkClick = (e: React.MouseEvent, linkId: string) => {
    e.preventDefault();
    const res = clickControl(registry, linkId);
    setStatus(res.ok ? null : res.message);
  };

  const topbarSections = plan.sections.filter((s) => s.component === "topbar");
  const bodySections = plan.sections.filter(
    (s) => s.component !== "topbar" && s.component !== "footer",
  );
  const footerSections = plan.sections.filter((s) => s.component === "footer");

  const topbarBlocks = topbarSections.flatMap((s) =>
    s.blockIds.map((id) => blockById.get(id)).filter((b): b is PageBlock => Boolean(b)),
  );
  const headerTexts = collectTexts(topbarBlocks.filter((b) => b.type === "header"));
  const navLinks = collectLinks(topbarBlocks.filter((b) => b.type === "nav" || b.type === "header"));

  return (
    <>
      <div
        className="mw-shell"
        hidden={!visible}
        data-contrast={highContrast ? "high" : undefined}
        style={{ ["--font-scale" as string]: String(fontScale) }}
      >
        <a className="skip-link" href="#mw-main">
          Skip to content
        </a>

        <header className="topbar" role="banner">
          <div className="topbar-inner">
            <div className="topbar-row">
              <div className="brand-group">
                <span className="brand-tag">MorphWeb</span>
                <span className="site-title">
                  {headerTexts[0] || model.title || "Untitled page"}
                </span>
              </div>
              <div className="toolbar" role="toolbar" aria-label="Display controls">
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
                <button type="button" onClick={() => onToggleVisible(false)}>
                  Show original
                </button>
              </div>
            </div>

            {navLinks.length > 0 && (
              <nav aria-label="Primary navigation">
                <ul className="nav-list">
                  {navLinks.map((link) => (
                    <li key={link.id}>
                      <a
                        className="nav-link"
                        href={link.href}
                        onClick={(e) => handleLinkClick(e, link.id)}
                      >
                        {link.label || link.href}
                      </a>
                    </li>
                  ))}
                </ul>
              </nav>
            )}
          </div>
        </header>

        <main id="mw-main" tabIndex={-1} className="container">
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

          {bodySections.map((sec, idx) => {
            const blocks = sec.blockIds
              .map((id) => blockById.get(id))
              .filter((b): b is PageBlock => Boolean(b));
            if (!blocks.length) return null;

            if (sec.component === "hero") {
              return (
                <section key={idx} className="hero">
                  <h1>{blocks[0].text || model.title}</h1>
                </section>
              );
            }

            if (sec.component === "noticeStrip") {
              return (
                <section key={idx} className="notice-strip" aria-label="Notices">
                  <span className="notice-label">Notice</span>
                  {blocks.map((b) => (
                    <p key={b.id}>{b.text}</p>
                  ))}
                </section>
              );
            }

            if (sec.component === "cardGrid") {
              const cards = blocks.flatMap((b) =>
                (b.links ?? []).map((link, i) => ({
                  link,
                  detail: b.items?.[i],
                })),
              );
              return (
                <section key={idx} className="card-grid" aria-label="Links">
                  {cards.map(({ link, detail }) => (
                    <div key={link.id} className="service-card">
                      <a href={link.href} onClick={(e) => handleLinkClick(e, link.id)}>
                        {link.label || link.href}
                      </a>
                      {detail && detail !== link.label && <p>{detail}</p>}
                    </div>
                  ))}
                </section>
              );
            }

            if (sec.component === "dataTable") {
              return blocks.map((b) => (
                <section key={b.id} className="table-card" aria-label="Data table">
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
              return blocks.map((b) => (
                <FormBlock
                  key={b.id}
                  fields={b.fields ?? []}
                  registry={registry}
                  onStatus={setStatus}
                />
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
                            {link.label || link.href}
                          </a>
                        </span>
                      ))}
                    </p>
                  );
                })}
              </section>
            );
          })}
        </main>

        {footerSections.length > 0 && (
          <footer className="footer" role="contentinfo">
            {footerSections
              .flatMap((s) =>
                s.blockIds.map((id) => blockById.get(id)).filter((b): b is PageBlock => Boolean(b)),
              )
              .map((b) => (
                <p key={b.id}>{collectTexts([b]).join(" ")}</p>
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
