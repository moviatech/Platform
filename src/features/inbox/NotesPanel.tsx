"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/Button";
import { RichText } from "@/components/ui/RichText";
import { hasMarkup } from "@/features/portal/rich-text";
import { formatDateTime } from "@/lib/utils/format";
import { addNote, deleteNote, updateNote } from "./actions";

export type NoteItem = { id: string; body: string; author: string | null; at: string };

function NoteRow({ conversationId, note, canEdit }: { conversationId: string; note: NoteItem; canEdit: boolean }) {
  const t = useTranslations("inbox");
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(note.body);
  const [pending, start] = useTransition();
  const save = () => {
    const form = new FormData();
    form.set("conversationId", conversationId);
    form.set("id", note.id);
    form.set("body", draft);
    start(async () => {
      await updateNote(form);
      setEditing(false);
      router.refresh();
    });
  };
  const remove = () => {
    if (!confirm(t("notes.confirmDelete"))) return;
    const form = new FormData();
    form.set("conversationId", conversationId);
    form.set("id", note.id);
    start(async () => {
      await deleteNote(form);
      router.refresh();
    });
  };
  return (
    <li className="rounded-xl border border-status-limited/40 bg-status-limited/[0.06] px-3 py-2.5">
      {editing ? (
        <textarea value={draft} onChange={(event) => setDraft(event.target.value)} rows={3} maxLength={20000} className="w-full resize-y rounded-lg border border-status-limited/40 bg-white px-2.5 py-2 text-[13px] focus:border-status-limited/70 focus:outline-none" />
      ) : hasMarkup(note.body) ? (
        <RichText text={note.body} className="break-words text-[13px]" />
      ) : (
        <p className="break-words whitespace-pre-wrap text-[13px]">{note.body}</p>
      )}
      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted">
        <span className="min-w-0 break-words">
          {note.author ? `${note.author} · ` : ""}
          <span className="whitespace-nowrap">{formatDateTime(note.at)}</span>
        </span>
        {canEdit && !editing && (
          <span className="ml-auto flex shrink-0 items-center gap-3 whitespace-nowrap">
            <button type="button" onClick={() => setEditing(true)} className="hover:text-ink">
              {t("notes.edit")}
            </button>
            <button type="button" onClick={remove} disabled={pending} className="hover:text-status-danger">
              {t("notes.delete")}
            </button>
          </span>
        )}
        {editing && (
          <span className="ml-auto flex shrink-0 items-center gap-3 whitespace-nowrap">
            <button type="button" onClick={save} disabled={pending || !draft.trim()} className="font-medium text-ink">
              {t("saveNote")}
            </button>
            <button
              type="button"
              onClick={() => {
                setDraft(note.body);
                setEditing(false);
              }}
              className="hover:text-ink"
            >
              {t("notes.cancel")}
            </button>
          </span>
        )}
      </div>
    </li>
  );
}

export function NotesPanel({ conversationId, notes, canEdit }: { conversationId: string; notes: NoteItem[]; canEdit: boolean }) {
  const t = useTranslations("inbox");
  const router = useRouter();
  const [draft, setDraft] = useState("");
  const [adding, setAdding] = useState(false);
  const [pending, start] = useTransition();
  const add = () => {
    if (!draft.trim()) return;
    const form = new FormData();
    form.set("conversationId", conversationId);
    form.set("body", draft);
    start(async () => {
      await addNote(form);
      setDraft("");
      setAdding(false);
      router.refresh();
    });
  };
  return (
    <section className="card p-5 text-[13px]">
      <h2 className="mb-1 text-sm font-semibold">{t("notes.title")}</h2>
      <p className="mb-3 text-[11px] text-muted">{t("noteHint")}</p>
      {notes.length === 0 ? (
        <p className="text-muted">{t("notes.empty")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {notes.map((note) => (
            <NoteRow key={note.id} conversationId={conversationId} note={note} canEdit={canEdit} />
          ))}
        </ul>
      )}
      {canEdit &&
        (adding ? (
          <div className="mt-3">
            <textarea value={draft} onChange={(event) => setDraft(event.target.value)} rows={3} maxLength={20000} autoFocus placeholder={t("notePlaceholder")} className="w-full resize-y rounded-xl border border-status-limited/40 bg-status-limited/[0.06] px-3 py-2 text-[13px] placeholder:text-muted/70 focus:border-status-limited/70 focus:outline-none" />
            <span className="mt-2 flex items-center gap-2">
              <Button type="button" size="sm" onClick={add} disabled={pending || !draft.trim()}>
                {t("saveNote")}
              </Button>
              <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => { setDraft(""); setAdding(false); }}>
                {t("notes.cancel")}
              </Button>
            </span>
          </div>
        ) : (
          <Button type="button" size="sm" variant="secondary" onClick={() => setAdding(true)} className="mt-3">
            {t("notes.add")}
          </Button>
        ))}
    </section>
  );
}
