import { openDatabase } from './db.ts';
import { Store } from './store.ts';

const [slug, name, repo, visibility] = process.argv.slice(2);
if (
  !slug || !/^[a-z\d-]+$/.test(slug) || !name || !repo || !/^[\w.-]+\/[\w.-]+$/.test(repo) ||
  (visibility !== 'public' && visibility !== 'private')
) {
  console.error('Usage: npm run product -- <slug> "<name>" <owner/repo> <public|private>');
  process.exit(1);
}
new Store(openDatabase(process.env.AXION_DATABASE ?? 'data/axion.db')).addProduct(slug, name, repo, visibility === 'public');
console.log(`Added ${name}.`);
