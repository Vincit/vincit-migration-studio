import { z } from 'zod';
import type { FieldMapping } from '@mms/mapping-core';

/** Most entries kept with the project; older ones fall off the front so the project file stays small. */
export const CHAT_LIMIT = 200;

export const CardStateSchema = z.enum(['pending', 'applied', 'skipped', 'failed', 'undone']);
export type CardState = z.infer<typeof CardStateSchema>;

/** A change card as saved: names and ids of the project's own structure and the user's text. No rows. */
const SavedCardSchema = z.strictObject({
  id: z.string(),
  sheet: z.string(),
  field: z.string(),
  structureId: z.string(),
  fieldId: z.string(),
  action: z.enum(['setDirect', 'setConstant', 'remove']),
  source: z.strictObject({ datasetId: z.string(), fieldId: z.string(), label: z.string() }).optional(),
  constantText: z.string().optional(),
  why: z.string(),
  replacesApproved: z.boolean(),
  base: z.string().optional(),
});

export const ChatEntrySchema = z.strictObject({
  id: z.string().min(1),
  role: z.enum(['user', 'assistant']),
  text: z.string(),
  at: z.string(),
  /** Where the user was looking when the question was sent, for example "Field: Region (Profit Center)". */
  scope: z.string().optional(),
  note: z.string().optional(),
  dropped: z.array(z.string()).optional(),
  cards: z
    .array(z.strictObject({ card: SavedCardSchema, state: CardStateSchema, reason: z.string().optional() }))
    .optional(),
});
export type ChatEntry = z.infer<typeof ChatEntrySchema>;

export const ChatHistorySchema = z.array(ChatEntrySchema).max(CHAT_LIMIT);

/** What a card replaced and what it wrote, kept in memory only so the user can undo it in this session. */
export interface ChatUndo {
  before: FieldMapping | undefined;
  after: FieldMapping | undefined;
}

export const undoKey = (entryId: string, cardId: string): string => `${entryId}\u0000${cardId}`;

export const capChat = (chat: readonly ChatEntry[]): ChatEntry[] => chat.slice(-CHAT_LIMIT);

/** Sets one card's state; everything else is the same object, so an unchanged chat is returned as is. */
export function setCard(chat: readonly ChatEntry[], entryId: string, cardId: string, state: CardState, reason?: string): ChatEntry[] {
  return chat.map((e) =>
    e.id !== entryId || !e.cards
      ? e
      : {
          ...e,
          cards: e.cards.map((c) => {
            if (c.card.id !== cardId) return c;
            return { card: c.card, state, ...(reason ? { reason } : {}) };
          }),
        },
  );
}
