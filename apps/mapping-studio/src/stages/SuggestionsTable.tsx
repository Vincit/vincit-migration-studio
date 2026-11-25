import { Button, Input, Text, makeStyles, tokens } from '@fluentui/react-components';
import { isUnsure, type Proposal, type ProposalItem } from '@mms/studio-model';
import { useState } from 'react';

const useStyles = makeStyles({
  wrap: { overflowX: 'auto' },
  sources: { display: 'flex', flexDirection: 'column', gap: tokens.spacingVerticalXS },
  source: { display: 'flex', alignItems: 'center', gap: tokens.spacingHorizontalXS },
  tag: {
    backgroundColor: tokens.colorPaletteYellowBackground2,
    borderRadius: tokens.borderRadiusMedium,
    padding: `0 ${tokens.spacingHorizontalS}`,
    whiteSpace: 'nowrap',
  },
  muted: { color: tokens.colorNeutralForeground3 },
});

export type SuggestionFilter = 'all' | 'edited' | 'unsure';
type Source = { table: string; field: string };

export const matchesFilter = (i: ProposalItem, f: SuggestionFilter): boolean =>
  f === 'all' || (f === 'edited' ? i.edited === true : isUnsure(i));

/** One source: two cells that are saved when the user leaves them, so typing never sends half a name. */
function SourceCells(props: {
  id: string;
  index: number;
  source: Source;
  locked: boolean;
  onCommit: (next: Source) => void;
  onRemove: () => void;
}) {
  const s = useStyles();
  const [draft, setDraft] = useState(props.source);
  const commit = (next: Source) => {
    if (next.table.trim() !== props.source.table || next.field.trim() !== props.source.field)
      props.onCommit({ table: next.table.trim(), field: next.field.trim() });
  };
  return (
    <div className={s.source}>
      <Input
        size="small"
        aria-label="Source table"
        value={draft.table}
        disabled={props.locked}
        data-testid={`suggestion-table-${props.id}-${props.index}`}
        onChange={(_, d) => setDraft({ ...draft, table: d.value })}
        onBlur={() => commit(draft)}
      />
      <Input
        size="small"
        aria-label="Source field"
        value={draft.field}
        disabled={props.locked}
        data-testid={`suggestion-field-${props.id}-${props.index}`}
        onChange={(_, d) => setDraft({ ...draft, field: d.value })}
        onBlur={() => commit(draft)}
      />
      <Button
        size="small"
        appearance="subtle"
        aria-label="Remove source"
        disabled={props.locked}
        onClick={props.onRemove}
        data-testid={`suggestion-remove-source-${props.id}-${props.index}`}
      >
        Remove
      </Button>
    </div>
  );
}

/** The suggestions as an editable table: where each target field comes from. A locked table cannot be edited. */
export function SuggestionsTable(props: {
  proposal: Proposal;
  locked: boolean;
  filter: SuggestionFilter;
  onEdit: (sheet: string, field: string, sources: Source[]) => void;
}) {
  const s = useStyles();
  /** Rows where the user pressed Add source: the blank cells live here until both are filled. */
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const setPend = (id: string, on: boolean) =>
    setPending((p) => {
      const n = new Set(p);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });
  /** Rows the user changed in this view stay visible, so a row does not vanish under the Unsure filter mid-edit. */
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  const edit = (sheet: string, field: string, sources: Source[]) => {
    setTouched((p) => new Set(p).add(`${sheet}.${field}`));
    props.onEdit(sheet, field, sources);
  };
  const rows = props.proposal.items.filter((i) => matchesFilter(i, props.filter) || touched.has(`${i.sheet}.${i.field}`));
  return (
    <div className={s.wrap}>
      <table data-testid="suggestions-table">
        <thead>
          <tr>
            <th align="left">Target field</th>
            <th align="left">Source table and field</th>
            <th align="left">Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((i) => {
            const id = `${i.sheet}.${i.field}`;
            const replace = (at: number, next: Source) => {
              if (next.table === '' && next.field === '')
                return edit(i.sheet, i.field, i.sources.filter((_, k) => k !== at));
              if (next.table === '' || next.field === '') return; // wait until both are filled
              edit(i.sheet, i.field, i.sources.map((x, n) => (n === at ? next : x)));
            };
            return (
              <tr key={id} data-testid={`suggestion-row-${id}`}>
                <td>
                  <strong>{i.field}</strong> <Text className={s.muted}>{i.sheet}</Text>
                </td>
                <td>
                  <div className={s.sources}>
                    {i.sources.map((src, n) => (
                      <SourceCells
                        key={`${n}-${src.table}-${src.field}`}
                        id={id}
                        index={n}
                        source={src}
                        locked={props.locked}
                        onCommit={(next) => replace(n, next)}
                        onRemove={() => edit(i.sheet, i.field, i.sources.filter((_, k) => k !== n))}
                      />
                    ))}
                    {pending.has(id) && (
                      <SourceCells
                        key="pending"
                        id={id}
                        index={i.sources.length}
                        source={{ table: '', field: '' }}
                        locked={props.locked}
                        onCommit={(next) => {
                          if (next.table === '' || next.field === '') return;
                          setPend(id, false);
                          edit(i.sheet, i.field, [...i.sources, next]);
                        }}
                        onRemove={() => setPend(id, false)}
                      />
                    )}
                    <Button
                      size="small"
                      appearance="subtle"
                      disabled={props.locked || pending.has(id)}
                      onClick={() => setPend(id, true)}
                      data-testid={`suggestion-add-source-${id}`}
                    >
                      + Add source
                    </Button>
                  </div>
                </td>
                <td>
                  {i.edited ? (
                    <span className={s.tag}>Edited by you</span>
                  ) : (
                    <Text className={s.muted}>{i.confidence ? `Claude, ${i.confidence}` : 'From file'}</Text>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {rows.length === 0 && (
        <Text className={s.muted} data-testid="suggestions-empty">
          No rows match this filter.
        </Text>
      )}
    </div>
  );
}
