// /.well-known/platform.json: who this platform is and which faces it offers
// (protocol: mhlscvk/platform-protokolu). Public; the content is sozlesme/platform.json.
import { readFileSync } from 'node:fs';
import { Router } from 'express';

const DOCUMENT = JSON.parse(readFileSync(new URL('../../../../sozlesme/platform.json', import.meta.url), 'utf-8'));

const router: Router = Router();
router.get('/.well-known/platform.json', (_req, res) => {
  res.json(DOCUMENT);
});
export default router;
