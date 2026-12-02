import { useRef, useState } from "react";
import type { FieldInfo } from "../content/extract";
import {
  clickControl,
  getInitialFieldState,
  isControlChecked,
  syncCheckable,
  updateControlValue,
  type ActionResult,
} from "./actions";
import {
  requestAiLayout,
  validateLayoutResponse,
  type LayoutResponse,
  type LayoutResult,
} from "./layout";
import { isButton, isSubmitButton } from "./pickForm";

type StatusBanner = { kind: "error" | "info"; message: string } | null;

function Control({
  field,
  registry,
  registerCheckable,
  onActionResult,
  onResyncCheckables,
  onSubmitKey,
}: {
  field: FieldInfo;
  registry: Map<string, Element>;
  registerCheckable: (id: string, node: HTMLInputElement | null) => void;
  onActionResult: (result: ActionResult) => void;
  onResyncCheckables: () => void;
  onSubmitKey: () => void;
}) {
  const initial = getInitialFieldState(registry, field);

  if (initial.unsupported) {
    return (
      <>
        <input id={field.id} type="file" disabled />
        <span className="note">File inputs are not supported.</span>
      </>
    );
  }

  if (field.tag === "input" && (field.type === "checkbox" || field.type === "radio")) {
    return (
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
          onResyncCheckables();
          onActionResult(result);
        }}
      />
    );
  }

  const common = {
    id: field.id,
    required: field.required,
    disabled: field.disabled,
    defaultValue: initial.defaultValue,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
      onActionResult(updateControlValue(registry, field.id, e.currentTarget.value)),
  };
  if (field.tag === "select") {
    return (
      <select {...common}>
        {field.options?.map((option, i) => <option key={i}>{option}</option>)}
      </select>
    );
  }
  if (field.tag === "textarea") return <textarea {...common} readOnly={field.readOnly} />;
  return (
    <input
      {...common}
      type={field.type}
      readOnly={field.readOnly}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          onSubmitKey();
        }
      }}
    />
  );
}

interface Props {
  title: string;
  fields: FieldInfo[];
  registry: Map<string, Element>;
  onClose: () => void;
  onImprove?: (fields: FieldInfo[]) => Promise<LayoutResult>;
  hasIframes?: boolean;
}

export function Overlay({
  title,
  fields,
  registry,
  onClose,
  onImprove = requestAiLayout,
  hasIframes = typeof document !== "undefined" && document.querySelectorAll("iframe").length > 0,
}: Props) {
  const [status, setStatus] = useState<StatusBanner>(null);
  const [layout, setLayout] = useState<LayoutResponse | null>(null);
  const [improving, setImproving] = useState(false);
  const improvingRef = useRef(false);
  const checkableRefs = useRef(new Map<string, HTMLInputElement>());

  const registerCheckable = (id: string, node: HTMLInputElement | null) => {
    if (node) checkableRefs.current.set(id, node);
    else checkableRefs.current.delete(id);
  };

  const resyncCheckables = () => {
    for (const [id, overlayInput] of checkableRefs.current) {
      const actual = isControlChecked(registry, id);
      if (typeof actual === "boolean") {
        overlayInput.checked = actual;
      }
    }
  };

  const handleResult = (result: ActionResult) => {
    setStatus(result.ok ? null : { kind: "error", message: result.message });
  };

  const submitField = fields.find(isSubmitButton);
  const handleEnterSubmit = () => {
    if (!submitField) return;
    const result = clickControl(registry, submitField.id);
    resyncCheckables();
    handleResult(result);
  };

  const handleImproveClick = async () => {
    if (improvingRef.current) return;
    improvingRef.current = true;
    setImproving(true);
    setStatus(null);
    const result = await onImprove(fields);
    improvingRef.current = false;
    setImproving(false);
    if (result.ok) {
      const valid = validateLayoutResponse(
        result.layout,
        fields.map((f) => f.id),
      );
      if (valid) {
        setLayout(valid);
        return;
      }
      setLayout(null);
      setStatus({ kind: "info", message: "AI returned an invalid layout; showing basic form." });
      return;
    }
    setLayout(null);
    setStatus({ kind: "error", message: result.message });
  };

  const fieldById = new Map(fields.map((f) => [f.id, f]));

  const renderItem = (field: FieldInfo, displayLabel: string) => {
    if (isButton(field)) {
      return (
        <button
          key={field.id}
          type="button"
          className={isSubmitButton(field) ? "btn-primary" : "btn-secondary"}
          disabled={field.disabled}
          onClick={() => {
            const result = clickControl(registry, field.id);
            resyncCheckables();
            handleResult(result);
          }}
        >
          {displayLabel || "Button"}
        </button>
      );
    }

    const isCheckable = field.tag === "input" && (field.type === "checkbox" || field.type === "radio");
    return (
      <label
        key={field.id}
        htmlFor={field.id}
        className={isCheckable ? "checkable" : "field"}
      >
        {isCheckable ? (
          <>
            <Control
              field={field}
              registry={registry}
              registerCheckable={registerCheckable}
              onActionResult={handleResult}
              onResyncCheckables={resyncCheckables}
              onSubmitKey={handleEnterSubmit}
            />
            <span className="label-text">
              {displayLabel || "Unlabelled field"}
              {field.required && <span className="required" aria-hidden="true">*</span>}
            </span>
          </>
        ) : (
          <>
            <span className="label-text">
              {displayLabel || "Unlabelled field"}
              {field.required && <span className="required" aria-hidden="true">*</span>}
            </span>
            <Control
              field={field}
              registry={registry}
              registerCheckable={registerCheckable}
              onActionResult={handleResult}
              onResyncCheckables={resyncCheckables}
              onSubmitKey={handleEnterSubmit}
            />
          </>
        )}
      </label>
    );
  };

  return (
    <div className="backdrop">
      <main role="dialog" aria-label="MorphWeb form">
        <header>
          <div className="title-wrap">
            <span className="brand-tag">MorphWeb</span>
            <h1>{layout?.heading || title || "Untitled page"}</h1>
          </div>
          <div className="actions">
            {fields.length > 0 && (
              <button
                type="button"
                className="btn-secondary"
                disabled={improving}
                onClick={handleImproveClick}
              >
                {improving ? (
                  <>
                    <span className="spinner" aria-hidden="true" />
                    <span>Improving...</span>
                  </>
                ) : (
                  "Improve with AI"
                )}
              </button>
            )}
            <button type="button" className="btn-secondary" onClick={onClose}>
              Show original page
            </button>
          </div>
        </header>
        <p className="note">Edits update the original page. Submit only when you click a button.</p>
        {status && (
          <div className={`status status-${status.kind}`}>
            <span role="status">{status.message}</span>
            <button
              type="button"
              className="status-dismiss"
              aria-label="Dismiss message"
              onClick={() => setStatus(null)}
            >
              ×
            </button>
          </div>
        )}
        {fields.length === 0 ? (
          <div className="status status-info">
            <span>
              {hasIframes
                ? "No form found on this page. Forms inside iframes cannot be edited here."
                : "No form found on this page."}
            </span>
          </div>
        ) : (
          <form className="group" onSubmit={(e) => e.preventDefault()}>
            {layout
              ? layout.sections.flatMap((section, idx) => [
                  <h2 key={`section-${idx}`} className="section-title">{section.title}</h2>,
                  ...section.fields.map((lf) => {
                    const field = fieldById.get(lf.id);
                    return field ? renderItem(field, lf.label) : null;
                  }),
                ])
              : fields.map((field) => renderItem(field, field.label))}
          </form>
        )}
      </main>
    </div>
  );
}
