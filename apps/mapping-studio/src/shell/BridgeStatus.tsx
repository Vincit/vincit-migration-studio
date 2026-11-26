import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Spinner,
  Text,
  makeStyles,
  tokens,
} from '@fluentui/react-components';
import { useEffect, useState } from 'react';
import { bridgeAvailable, bridgeControl, type BridgeState } from '../lib/bridge';

const useStyles = makeStyles({
  wrap: { display: 'flex', alignItems: 'center', gap: tokens.spacingHorizontalS },
  light: { width: '10px', height: '10px', borderRadius: '50%', display: 'inline-block' },
  on: { backgroundColor: tokens.colorPaletteGreenBackground3 },
  off: { backgroundColor: tokens.colorNeutralForeground4 },
});

/**
 * A light for the local Claude bridge. In the dev server it also offers Start and Restart; restarting asks first,
 * because a question that is being answered is lost.
 */
export function BridgeStatus() {
  const s = useStyles();
  const [running, setRunning] = useState<boolean | undefined>();
  const [canControl, setCanControl] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [message, setMessage] = useState<string | undefined>();

  useEffect(() => {
    let live = true;
    const tick = () =>
      void bridgeControl.status().then(async (st) => {
        const up = st ? st.state === 'running' : await bridgeAvailable();
        if (!live) return;
        setCanControl(st !== undefined);
        setRunning(up);
      });
    tick();
    const t = window.setInterval(tick, 15000);
    return () => {
      live = false;
      window.clearInterval(t);
    };
  }, []);

  const act = async (run: () => Promise<BridgeState | undefined>) => {
    setBusy(true);
    setMessage(undefined);
    const r = await run();
    setBusy(false);
    if (r) {
      setRunning(r.state === 'running');
      if (r.message) setMessage(r.message);
    } else setMessage('The app could not reach the dev server to do that.');
  };

  if (running === undefined) return null;
  return (
    <div className={s.wrap} data-testid="bridge-status">
      <span className={`${s.light} ${running ? s.on : s.off}`} data-testid="bridge-light" data-running={running ? 'true' : 'false'} aria-hidden="true" />
      <Text size={200} data-testid="bridge-label">
        {busy ? 'Claude bridge: working' : running ? 'Claude bridge: running' : 'Claude bridge: stopped'}
      </Text>
      {busy && <Spinner size="extra-tiny" />}
      {canControl && !busy && !running && (
        <Button size="small" appearance="outline" data-testid="bridge-start" onClick={() => void act(bridgeControl.start)}>
          Start
        </Button>
      )}
      {canControl && !busy && running && (
        <Button size="small" appearance="subtle" data-testid="bridge-restart" onClick={() => setConfirm(true)}>
          Restart
        </Button>
      )}
      {message && (
        <Text size={200} data-testid="bridge-message">
          {message}
        </Text>
      )}
      <Dialog open={confirm} onOpenChange={(_, d) => !d.open && setConfirm(false)}>
        <DialogSurface>
          <DialogBody>
            <DialogTitle>Restart the Claude bridge?</DialogTitle>
            <DialogContent>
              The running bridge is stopped and a new one starts. A question that Claude is answering right now is lost; you can ask it again.
            </DialogContent>
            <DialogActions>
              <Button
                appearance="primary"
                data-testid="bridge-restart-confirm"
                onClick={() => {
                  setConfirm(false);
                  void act(bridgeControl.restart);
                }}
              >
                Restart
              </Button>
              <Button onClick={() => setConfirm(false)}>Cancel</Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </div>
  );
}
