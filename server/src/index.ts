import express from 'express';
import cors from 'cors';
import {
  DEFAULT_AMBIENT_TEMP_C,
  type HomeState,
} from '@smart-home/shared';

const PORT = Number(process.env.PORT ?? 3001);

const app = express();
app.use(cors());
app.use(express.json());

// Placeholder in-memory state for initial template (SQLite + simulation coming in next slice)
const state: HomeState = {
  lightOn: false,
  acOn: false,
  acTargetTempC: 24,
  blindState: 'closed',
  roomTempC: DEFAULT_AMBIENT_TEMP_C,
  updatedAt: new Date().toISOString(),
};

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

app.get('/api/state', (_req, res) => {
  res.json(state);
});

app.listen(PORT, () => {
  console.log(`[server] listening on http://localhost:${PORT}`);
});
