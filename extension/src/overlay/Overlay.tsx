import type { FieldInfo } from "../content/extract";
import { isButton } from "./pickForm";

function Control({ field }: { field: FieldInfo }) {
  const common = { id: field.id, required: field.required, disabled: field.disabled };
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
  onClose: () => void;
}

export function Overlay({ title, fields, onClose }: Props) {
  return (
    <div className="backdrop">
      <main role="dialog" aria-label="MorphWeb preview">
        <header>
          <h1>{title || "Untitled page"}</h1>
          <button type="button" onClick={onClose}>Close</button>
        </header>
        <p className="note">Preview only. Nothing here changes the original page yet.</p>
        {fields.length === 0 && <p>No form found on this page.</p>}
        <form onSubmit={(e) => e.preventDefault()}>
          {fields.map((field) =>
            isButton(field) ? (
              <button key={field.id} type="button" disabled>{field.label || "Button"}</button>
            ) : (
              <label key={field.id} htmlFor={field.id}>
                <span>{field.label || "Unlabelled field"}</span>
                <Control field={field} />
              </label>
            ),
          )}
        </form>
      </main>
    </div>
  );
}
