import { Text, makeStyles, tokens } from '@fluentui/react-components';
import { useState } from 'react';
import { FileButton } from './common';

const useStyles = makeStyles({
  zone: {
    border: `2px dashed ${tokens.colorNeutralStroke1}`,
    borderRadius: tokens.borderRadiusMedium,
    padding: tokens.spacingVerticalL,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: tokens.spacingVerticalS,
    backgroundColor: tokens.colorNeutralBackground2,
  },
  over: {
    border: `2px dashed ${tokens.colorBrandStroke1}`,
    backgroundColor: tokens.colorBrandBackground2,
  },
});

/**
 * Upload on screen: drag files here or browse. Shows what the step expects, so nobody has to guess the format.
 * Every step that needs a file from the user uses this.
 */
export function UploadZone({
  label,
  expects,
  accept,
  multiple,
  onFiles,
  testId,
}: {
  label: string;
  /** One line: the formats and columns this step reads. */
  expects: string;
  accept: string;
  multiple?: boolean;
  onFiles: (files: File[]) => void;
  testId: string;
}) {
  const s = useStyles();
  const [over, setOver] = useState(false);
  return (
    <div
      className={`${s.zone} ${over ? s.over : ''}`}
      data-testid={`${testId}-zone`}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const files = Array.from(e.dataTransfer.files);
        if (files.length > 0) onFiles(multiple ? files : files.slice(0, 1));
      }}
    >
      <Text>Drag a file here, or</Text>
      <FileButton
        label={label}
        accept={accept}
        {...(multiple !== undefined ? { multiple } : {})}
        onFiles={onFiles}
        testId={testId}
      />
      <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
        {expects}
      </Text>
    </div>
  );
}
