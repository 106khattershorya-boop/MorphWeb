import { useState } from "react";
import type { FieldInfo } from "../content/extract";
import { clickControl, updateControlValue, type ActionResult } from "./actions";
import { isButton } from "./pickForm";

function Control({
  field,
  onValueChange,
}: {
  field: FieldInfo;
  onValueChange: (id: string, value: string) => void;
}) {
  const common = {
    id: field.id,
    required: field.required,
    disabled: field.disabled,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
      onValueChange(field.id, e.currentTarget.value),
  };
  if (field.tag === "select") {
    return (
      <select {...common}>
        {field.options?.map((option, i) => <option key={i}>{option}</option>)}
      </select>
    );
  }
  if (field.tag === "textarea") return <textarea {...common} readOnly={field.readOnly} />;
  return <input {...common} type={field.type} readOnly={field.readOnly} />;
}

interface Props {
  title: string;
  fields: FieldInfo[];
  registry: Map<string, Element>;
  onClose: () => void;
}

export function Overlay({ title, fields, registry, onClose }: Props) {
  const [status, setStatus] = useState<string | null>(null);
  const handleResult = (result: ActionResult) => {
    setStatus(result.ok ? null : result.message);
  };

  return (
    <div className="backdrop">
      <main role="dialog" aria-label="MorphWeb form">
        <header>
          <h1>{title || "Untitled page"}</h1>
          <button type="button" onClick={onClose}>Close</button>
        </header>
        <p className="note">Edits update the original page. Submit only when you click a button.</p>
        {status && <p className="status" role="status">{status}</p>}
        {fields.length === 0 && <p>No form found on this page.</p>}
        <form onSubmit={(e) => e.preventDefault()}>
          {fields.map((field) =>
            isButton(field) ? (
              <button
                key={field.id}
                type="button"
                disabled={field.disabled}
                onClick={() => handleResult(clickControl(registry, field.id))}
              >
                {field.label || "Button"}
              </button>
            ) : (
              <label key={field.id} htmlFor={field.id}>
                <span>{field.label || "Unlabelled field"}</span>
                <Control
                  field={field}
                  onValueChange={(id, value) => handleResult(updateControlValue(registry, id, value))}
                />
              </label>
            ),
          )}
        </form>
      </main>
    </div>
  );
}
