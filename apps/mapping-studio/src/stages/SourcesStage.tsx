import {
  Accordion,
  AccordionHeader,
  AccordionItem,
  AccordionPanel,
  Badge,
  Button,
  MessageBar,
  MessageBarBody,
  Select,
  Text,
  makeStyles,
  tokens,
} from '@fluentui/react-components';
import type { Diagnostic, Relationship } from '@mms/mapping-core';
import { useState } from 'react';
import { FileButton, Notices, Section, SeverityBadge } from '../components/common';
import { STRUCTURE_SOURCE_ID, type ImportedSource } from '@mms/file-import';
import {
  applyDescriptions,
  datasetsWithoutData,
  matchTables,
  descriptionEditsFromTexts,
  verifyTablePlan,
} from '@mms/studio-model';
import { SourceFilesPanel, type Attachment, type Unmatched } from './SourceFilesPanel';
import { UploadZone } from '../components/UploadZone';
import { useStudio } from '../context';
import { useOptionalWorkspace } from '../workspace';
import {
  notice,
  readDictionaryFile,
  readSourceFiles,
  readTextDictionaryFile,
  type Notice,
} from '../lib/files';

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
  spacer: { marginLeft: 'auto' },
  muted: { color: tokens.colorNeutralForeground3 },
  list: { display: 'flex', flexDirection: 'column', gap: tokens.spacingVerticalM },
  tableWrap: { overflowX: 'auto' },
});

const pct = (n: number): string => `${Number.isInteger(n) ? n : n.toFixed(2)}%`;

export function SourcesStage() {
  const s = useStyles();
  const { state, send, profiles } = useStudio();
  const ws = useOptionalWorkspace();
  const [notices, setNotices] = useState<Notice[]>([]);
  const sources = state.project.sourceDefinitions;
  const rels = state.project.mappingDefinition.relationships;
  const missing = datasetsWithoutData(state);

  // With a workspace, every file the user adds is also copied into the object's folder.
  const keep = async (files: File[], kind: 'sources' | 'dictionary') => {
    if (!ws) return;
    for (const f of files) {
      if (kind === 'sources' && !/\.(csv|xlsx)$/i.test(f.name)) continue;
      const r = await ws.saveInput(kind, f);
      if (!r.ok)
        setNotices((cur) => [
          ...cur,
          notice('warning', `"${f.name}" was not copied into the workspace folder: ${r.message}`),
        ]);
    }
  };

  const structureTables = sources.find((x) => x.id === STRUCTURE_SOURCE_ID)?.datasets ?? [];
  const [attachments, setAttachments] = useState<Record<string, Attachment>>({});
  const [unmatched, setUnmatched] = useState<Unmatched[]>([]);

  // With tables built from structure, a file goes to the table of its name and never makes a second one.
  const route = (imported: ImportedSource[], legacy: 'sourceAdded' | 'rowsAttached') => {
    for (const i of imported) {
      if (structureTables.length === 0) {
        send({ type: legacy, imported: i });
        continue;
      }
      const all = sources.flatMap((x) => x.datasets).map((d) => ({ id: d.id as string, name: d.name }));
      const ms = matchTables(all, i.source.datasets.map((d) => ({ id: d.id as string, name: d.name })));
      const hits = ms.filter((m) => m.datasetId);
      if (hits.length > 0) send({ type: 'filesAttached', imported: i });
      setAttachments((cur) => ({
        ...cur,
        ...Object.fromEntries(hits.map((m) => [m.datasetId!, { imported: i, incomingId: m.incomingId, overrides: {} }])),
      }));
      setUnmatched((cur) => [
        ...cur,
        ...ms.filter((m) => !m.datasetId).map((m) => ({ key: `${i.source.id}/${m.incomingId}/${cur.length}`, imported: i, incomingId: m.incomingId, name: m.incomingName })),
      ]);
    }
  };
  const addFiles = async (files: File[]) => {
    void keep(files, 'sources');
    const { imported, notices: n } = await readSourceFiles(files);
    setNotices((cur) => [...cur, ...n]);
    route(imported, 'sourceAdded');
  };
  const attachRows = async (files: File[]) => {
    void keep(files, 'sources');
    const { imported, notices: n } = await readSourceFiles(files);
    setNotices((cur) => [...cur, ...n]);
    route(imported, 'rowsAttached');
  };
  const fix = (datasetId: string, columnId: string, fieldId: string) => {
    const a = attachments[datasetId];
    if (!a) return;
    const overrides = { ...a.overrides, [columnId]: fieldId };
    setAttachments((cur) => ({ ...cur, [datasetId]: { ...a, overrides } }));
    send({ type: 'filesAttached', imported: a.imported, assignments: { [a.incomingId]: datasetId }, overrides });
  };
  const assign = (u: Unmatched, datasetId: string) => {
    send({ type: 'filesAttached', imported: u.imported, assignments: { [u.incomingId]: datasetId } });
    setAttachments((cur) => ({ ...cur, [datasetId]: { imported: u.imported, incomingId: u.incomingId, overrides: {} } }));
    setUnmatched((cur) => cur.filter((x) => x.key !== u.key));
  };
  const addAsTable = (u: Unmatched) => {
    send({ type: 'sourceAdded', imported: u.imported });
    setUnmatched((cur) => cur.filter((x) => x.key !== u.key));
  };
  const addDictionary = async (files: File[]) => {
    void keep(files.slice(0, 1), 'dictionary');
    const r = await readDictionaryFile(files[0]!);
    if ('error' in r) setNotices((cur) => [...cur, notice('error', r.error)]);
    else send({ type: 'dictionaryLoaded', dictionary: r.dictionary, diagnostics: r.diagnostics });
  };

  const addDescriptions = async (files: File[]) => {
    const r = await readTextDictionaryFile(files[0]!);
    if ('error' in r) {
      setNotices((cur) => [...cur, notice('error', r.error)]);
      return;
    }
    const { edits, tables, fields } = descriptionEditsFromTexts(state.project, r.texts);
    if (tables + fields === 0) {
      setNotices((cur) => [
        ...cur,
        notice('warning', 'No loaded table or field matches these descriptions. Load the tables first, then add them again.'),
      ]);
      return;
    }
    send({
      type: 'projectEdited',
      project: applyDescriptions(state.project, edits, new Date().toISOString()),
    });
    setNotices((cur) => [
      ...cur,
      notice('info', `Added descriptions to ${tables} tables and ${fields} fields.`),
    ]);
  };

  const plan = state.tablePlan;
  const checks = plan ? verifyTablePlan(plan, state.project, state.dictionary) : [];

  const datasetName = (id: string): string =>
    sources.flatMap((x) => x.datasets).find((d) => d.id === id)?.name ?? id;
  const fieldName = (id: string): string =>
    sources
      .flatMap((x) => x.datasets)
      .flatMap((d) => d.fields)
      .find((f) => f.id === id)?.displayName ?? id;

  return (
    <>
      {plan && (
        <Section
          title={`Tables to load (${checks.filter((c) => c.loaded).length} of ${checks.length} loaded)`}
          hint="From the table list. Give a table as an empty file with only its column headers, or with data. Empty files are enough to start mapping."
        >
          <UploadZone
            label="Add table files"
            expects="One .csv or .xlsx file per table, named after the table (for example ANLA.csv). Header-only files are fine."
            accept=".csv,.xlsx"
            multiple
            onFiles={(f) => void addFiles(f)}
            testId="tables-files-input"
          />
          <UploadZone
            label="Add table and field descriptions"
            expects="Optional. SAP DD02T or DD03T export (.csv) with TABNAME, FIELDNAME and DDTEXT. Names and texts only."
            accept=".csv"
            onFiles={(f) => void addDescriptions(f)}
            testId="descriptions-input"
          />
          <ul data-testid="tables-checklist">
            {checks.map((c) => (
              <li key={c.table} data-testid={`table-check-${c.table}`}>
                <strong>{c.table}</strong>{' '}
                {c.loaded ? 'loaded' : 'not loaded'}
                {c.structure === 'none'
                  ? ', fields not checked yet (check in SE11)'
                  : `, ${c.verified.length} fields verified${c.missing.length > 0 ? `, not in the table: ${c.missing.join(', ')}` : ''}`}
              </li>
            ))}
          </ul>
        </Section>
      )}
      <Section
        title="Source files"
        hint="Add the CSV or Excel files you migrate from. An optional field dictionary adds technical names, types and keys. Structures of the tables you need are given in Source structure."
        actions={
          <div className={s.row}>
            <FileButton
              label="Add source files"
              accept=".csv,.xlsx"
              multiple
              appearance="primary"
              testId="source-files-input"
              onFiles={(f) => void addFiles(f)}
            />
            <FileButton
              label="Add field dictionary"
              accept=".csv"
              testId="dictionary-input"
              onFiles={(f) => void addDictionary(f)}
            />
          </div>
        }
      >
        <Notices
          notices={notices}
          onDismiss={(id) => setNotices((cur) => cur.filter((n) => n.id !== id))}
        />
        {structureTables.length > 0 && (
          <SourceFilesPanel
            tables={structureTables}
            attachments={attachments}
            unmatched={unmatched}
            onFix={fix}
            onAssign={assign}
            onAddAsTable={addAsTable}
          />
        )}
        {missing.length > 0 && (
          <MessageBar intent="warning" data-testid="missing-data-banner">
            <MessageBarBody>
              The rows of{' '}
              {missing.length === 1 ? 'one dataset are' : `${missing.length} datasets are`} not
              loaded ({missing.map((m) => m.name).join(', ')}). A project keeps the mapping, not the
              rows: choose the same source files again to test or run.
            </MessageBarBody>
            <FileButton
              label="Load source data"
              accept=".csv,.xlsx"
              multiple
              appearance="primary"
              testId="reattach-input"
              onFiles={(f) => void attachRows(f)}
            />
          </MessageBar>
        )}
        {state.dictionary && (
          <MessageBar intent="success">
            <MessageBarBody data-testid="dictionary-loaded">
              Field dictionary loaded: {state.dictionary.entries.length} fields.
            </MessageBarBody>
          </MessageBar>
        )}
        {sources.length === 0 && (
          <div className={s.card}>
            <Text weight="semibold">No files yet</Text>
            <Text className={s.muted}>
              Choose “Add source files” and select one or more .csv or .xlsx files. Each Excel sheet
              becomes its own dataset.
            </Text>
          </div>
        )}
        <div className={s.list}>
          {sources.map((source) => {
            const diags: readonly Diagnostic[] = state.importDiagnostics[source.id] ?? [];
            return (
              <div key={source.id} className={s.card} data-testid={`source-${source.name}`}>
                <div className={s.row}>
                  <Text weight="semibold" size={400}>
                    {source.name}
                  </Text>
                  <Badge appearance="outline">{source.sourceType.toUpperCase()}</Badge>
                  <Button
                    className={s.spacer}
                    size="small"
                    appearance="subtle"
                    onClick={() => send({ type: 'sourceRemoved', sourceId: source.id })}
                    aria-label={`Remove ${source.name}`}
                  >
                    Remove
                  </Button>
                </div>
                {diags.filter((d) => d.severity !== 'info').length > 0 && (
                  <MessageBar
                    intent={diags.some((d) => d.severity === 'error') ? 'error' : 'warning'}
                  >
                    <MessageBarBody>
                      {diags
                        .filter((d) => d.severity !== 'info')
                        .map((d, i) => (
                          <div key={i}>{d.message}</div>
                        ))}
                    </MessageBarBody>
                  </MessageBar>
                )}
                <Accordion collapsible multiple>
                  {source.datasets.map((ds) => {
                    const profile = profiles.get(ds.id);
                    return (
                      <AccordionItem key={ds.id} value={ds.id}>
                        <AccordionHeader>
                          <span data-testid={`dataset-${ds.name}`}>
                            {ds.name}
                            {ds.description ? ` (${ds.description})` : ''} —{' '}
                            {profile ? `${profile.rowCount} rows` : 'data not loaded'},{' '}
                            {ds.fields.length} fields
                          </span>
                        </AccordionHeader>
                        <AccordionPanel>
                          <div className={s.tableWrap}>
                            <table className="data" aria-label={`Fields of ${ds.name}`}>
                              <thead>
                                <tr>
                                  <th>Field</th>
                                  {ds.fields.some((f) => f.description) && <th>Description</th>}
                                  <th>Technical name</th>
                                  <th>Type</th>
                                  <th>Key</th>
                                  <th>Filled</th>
                                  <th>Distinct</th>
                                  <th>Unique</th>
                                  <th>Sample values</th>
                                </tr>
                              </thead>
                              <tbody>
                                {ds.fields.map((f) => {
                                  const p = profile?.fields.find((x) => x.fieldId === f.id);
                                  return (
                                    <tr key={f.id}>
                                      <td>{f.displayName}</td>
                                      {ds.fields.some((x) => x.description) && (
                                        <td>{f.description ?? ''}</td>
                                      )}
                                      <td>{f.technicalName ?? ''}</td>
                                      <td>
                                        {f.datatype === 'unknown'
                                          ? (p?.inferredDatatype ?? '')
                                          : f.datatype}
                                      </td>
                                      <td>{f.isKey ? 'Key' : ''}</td>
                                      <td data-testid={`fill-${ds.name}-${f.displayName}`}>
                                        {p ? pct(p.fillPercentage) : ''}
                                      </td>
                                      <td>{p?.distinctCount ?? ''}</td>
                                      <td>
                                        {p
                                          ? p.uniqueness === 'unique'
                                            ? 'Yes'
                                            : p.uniqueness === 'notUnique'
                                              ? 'No'
                                              : ''
                                          : ''}
                                      </td>
                                      <td>{p?.representativeValues.join(', ') ?? ''}</td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        </AccordionPanel>
                      </AccordionItem>
                    );
                  })}
                </Accordion>
              </div>
            );
          })}
        </div>
      </Section>

      {rels.length > 0 && (
        <Section
          title="Joins between the files"
          hint="Joins are optional. The app suggests joins from names, keys and values; only confirmed joins are used when mappings run, so you can ignore them or reject them all."
          actions={
            rels.some((r) => r.status === 'suggested') ? (
              <Button
                data-testid="reject-all-joins"
                onClick={() => send({ type: 'relationshipsRejectedAll' })}
              >
                Reject all suggested joins
              </Button>
            ) : undefined
          }
        >
          <div className={s.list}>
            {rels.map((r) => (
              <RelationshipCard
                key={r.id}
                r={r}
                left={datasetName(r.leftDatasetId)}
                right={datasetName(r.rightDatasetId)}
                fieldName={fieldName}
              />
            ))}
          </div>
        </Section>
      )}
    </>
  );
}

function RelationshipCard({
  r,
  left,
  right,
  fieldName,
}: {
  r: Relationship;
  left: string;
  right: string;
  fieldName: (id: string) => string;
}) {
  const s = useStyles();
  const { state, send } = useStudio();
  const note = state.suggestionNotes[r.id];
  const keys = r.keys
    .map((k) =>
      fieldName(k.leftFieldId) === fieldName(k.rightFieldId)
        ? fieldName(k.leftFieldId)
        : `${fieldName(k.leftFieldId)} = ${fieldName(k.rightFieldId)}`,
    )
    .join(' + ');
  return (
    <div className={s.card} data-testid={`relationship-${r.id}`}>
      <div className={s.row}>
        <Text weight="semibold" size={400}>
          {left} ⇄ {right}
        </Text>
        <Badge
          appearance="tint"
          color={
            r.status === 'confirmed' ? 'success' : r.status === 'rejected' ? 'danger' : 'warning'
          }
          data-testid={`relationship-status-${r.id}`}
        >
          {r.status === 'suggested'
            ? 'Suggested'
            : r.status === 'confirmed'
              ? 'Confirmed'
              : 'Rejected'}
        </Badge>
        <Text className={s.muted}>{r.cardinality}</Text>
        <div className={s.spacer} />
        {r.status === 'suggested' ? (
          <>
            <Button
              appearance="primary"
              onClick={() =>
                send({ type: 'relationshipDecided', relationshipId: r.id, status: 'confirmed' })
              }
            >
              Confirm join
            </Button>
            <Button
              onClick={() =>
                send({ type: 'relationshipDecided', relationshipId: r.id, status: 'rejected' })
              }
            >
              Reject
            </Button>
          </>
        ) : (
          <Button
            onClick={() =>
              send({ type: 'relationshipDecided', relationshipId: r.id, status: 'suggested' })
            }
          >
            Undo
          </Button>
        )}
      </div>
      <Text>Keys: {keys}</Text>
      <div className={s.row}>
        <label htmlFor={`jt-${r.id}`}>
          <Text>Join type</Text>
        </label>
        <Select
          id={`jt-${r.id}`}
          value={r.joinType}
          onChange={(_, d) =>
            send({
              type: 'relationshipJoinType',
              relationshipId: r.id,
              joinType: d.value as Relationship['joinType'],
            })
          }
        >
          <option value="left">Left join: keep rows without a match</option>
          <option value="inner">Inner join: only rows that match</option>
        </Select>
      </div>
      {note && note.evidence.length > 0 && (
        <Text className={s.muted}>Why: {note.evidence.join('; ')}.</Text>
      )}
      {note?.diagnostics.map((d, i) => (
        <MessageBar key={i} intent="warning">
          <MessageBarBody>
            <SeverityBadge severity={d.severity} /> {d.message}
          </MessageBarBody>
        </MessageBar>
      ))}
    </div>
  );
}
