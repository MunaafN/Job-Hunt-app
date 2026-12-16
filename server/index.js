import app from './app.js';
import { initDatabase } from './db.js';
import { startDailyScheduler } from './scheduler.js';

const PORT = Number(process.env.PORT) || 3001;

await initDatabase();
startDailyScheduler();

app.listen(PORT, () => {
  console.log(`[JobHuntServer] Listening on http://localhost:${PORT}`);
});
