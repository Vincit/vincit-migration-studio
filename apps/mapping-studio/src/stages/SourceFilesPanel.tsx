import { Button, Select, Text, makeStyles, tokens } from '@fluentui/react-components';
import type { ImportedSource } from '@mms/file-import';
import { alignToDataset, incomingTable } from '@mms/studio-model';
import type { SourceDataset } from '@mms/mapping-core';
import { useStudio } from '../context';

/** A file attached to a table, kept so the report can be shown and a column fixed by hand. */
export interface Attachment {
  imported: ImportedSource;
  incomingId: string;
  overrides: Record<string, string>;
}
/** A dataset of a file that matched no table. */
export interface Unmatched {
  key: string;
  imported: ImportedSource;
  incomingId: string;
  name: string;
}

const useStyles = makeStyles({
  card: {
    backgroundColor: tokens.colorNeutralBackground1,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusMedium,
    padding: tokens.spacingVerticalM,
    display: 'flex',
    flexDirection: 'column',
    gap: tokens.spacingVerticalS,
  },
  row: { display: 'flex', alignItems: 'center', gap: tokens.spacingHorizontalM, flexWrap: 'wrap' },
  muted: { color: tokens.colorNeutralForeground3 },
});

export function SourceFilesPanel(props: {
  tables: readonly SourceDataset[];
  attachments: Record<string, Attachment>;
  unmatched: readonly Unmatched[];
  onFix: (datasetId: string, columnId: string, fieldId: string) => void;
  onAssign: (u: Unmatched, datasetId: string) => void;
  onAddAsTable: (u: Unmatched) => void;
}) {
  const s = useStyles();
  const { state } = useStudio();
  return (
    <div className={s.card} data-testid="files-table">
      <Text weight="semibold">Files for the mapped tables</Text>
      <Text className={s.muted}>
        A file is matched to a table by its name and its columns by their names, in any order. Missing columns stay
        empty; extra columns are ignored.
      </Text>
      {props.tables.map((t) => {
        const rows = state.data[t.id]?.rows.length;
        const att = props.attachments[t.id];
        const table = att ? incomingTable(att.imported, att.incomingId) : undefined;
        const res = att && table ? alignToDataset(t, table, att.overrides) : undefined;
        const label = (f: { displayName: string; technicalName?: string | undefined }) => f.technicalName || f.displayName;
        return (
          <div key={t.id} data-testid={`files-row-${t.name}`}>
            <div className={s.row}>
              <strong>{t.name}</strong>
              <span>{rows === undefined ? 'Missing' : `Received, ${rows} rows`}</span>
            </div>
            {res && table && (
              <div data-testid={`files-report-${t.name}`} className={s.muted}>
                Matched {res.report.matched.length} of {t.fields.length} fields.
                {res.report.missing.length > 0 && <div>Missing in the file: {res.report.missing.join(', ')}</div>}
                {res.report.extra.length > 0 && (
                  <div>
                    Extra in the file (ignored unless you pick a field):
                    {table.fields
                      .filter((c) => res.report.extra.includes(c.displayName))
                      .map((c, n) => (
                        <span key={c.id} className={s.row}>
                          {c.displayName}
                          <Select
                            size="small"
                            aria-label={`Field for ${c.displayName}`}
                            data-testid={`extra-${t.name}-${n}`}
                            value=""
                            onChange={(_, d) => d.value && props.onFix(t.id, c.id, d.value)}
                          >
                            <option value="">Ignore</option>
                            {t.fields
                              .filter((f) => res.report.missing.includes(label(f)))
                              .map((f) => (
                                <option key={f.id} value={f.id}>
                                  {label(f)}
                                </option>
                              ))}
                          </Select>
                        </span>
                      ))}
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
      {props.unmatched.length > 0 && (
        <div data-testid="files-unmatched">
          <Text weight="semibold">Files that match no table</Text>
          {props.unmatched.map((u, n) => (
            <div key={u.key} className={s.row}>
              <span>{u.name}</span>
              <Select
                size="small"
                aria-label={`Table for ${u.name}`}
                data-testid={`assign-${n}`}
                value=""
                onChange={(_, d) => d.value && props.onAssign(u, d.value)}
              >
                <option value="">Assign to a table…</option>
                {props.tables.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </Select>
              <Button size="small" onClick={() => props.onAddAsTable(u)}>
                Add as its own table
              </Button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
