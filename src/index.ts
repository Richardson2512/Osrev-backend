import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { contextMiddleware, getDevContext } from './config/context';
import { contacts } from './routes/contacts';
import { accounts } from './routes/accounts';
import { deals } from './routes/deals';
import { imports } from './routes/imports';
import { trash } from './routes/trash';
import { outreach } from './routes/outreach';
import { inbound } from './routes/inbound';
import { feed } from './routes/feed';
import { buddy } from './routes/buddy';
import { notifications } from './routes/notifications';
import { comms } from './routes/comms';
import { track } from './routes/track';
import { mailboxes, suppressions } from './routes/mailboxes';
import { misc } from './routes/misc';
import { agents } from './routes/agents';
import { proposals } from './routes/proposals';
import { bootstrapAgents } from './agents';

const app = express();
app.use(cors());
app.use(express.json({ limit: '5mb' }));

app.get('/health', (_req, res) => res.json({ ok: true, service: 'osrev-api' }));

// public tracking endpoints (/t/o, /t/c, /u) - no auth; org resolved from the track token
app.use(track);

// attach dev org/user context to every /api request
app.use('/api', contextMiddleware);
app.use('/api/contacts', contacts);
app.use('/api/accounts', accounts);
app.use('/api/deals', deals);
app.use('/api/imports', imports);
app.use('/api/trash', trash);
app.use('/api/outreach', outreach);
app.use('/api/inbound', inbound);
app.use('/api/feed', feed);
app.use('/api/buddy', buddy);
app.use('/api/notifications', notifications);
app.use('/api/comms', comms);
app.use('/api/mailboxes', mailboxes);
app.use('/api/suppressions', suppressions);
app.use('/api/agents', agents);
app.use('/api/proposals', proposals);
app.use('/api', misc);

const PORT = Number(process.env.PORT ?? 4000);

getDevContext()
  .then((ctx) => {
    bootstrapAgents();
    app.listen(PORT, () => {
      console.log(`[osrev-api] listening on http://localhost:${PORT} (org ${ctx.orgId})`);
      console.log('[osrev-api] run the agent separately: npm run agent');
    });
  })
  .catch((e) => {
    console.error('[osrev-api] failed to start (is Postgres running + migrated?)', e);
    process.exit(1);
  });
