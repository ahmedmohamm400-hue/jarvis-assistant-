import { execFileSync } from 'node:child_process';
import { validateAddedLines } from '../self-improve-policy.js';
const diff = execFileSync('git', ['diff', '--unified=0'], { encoding: 'utf8' });
if (!diff.trim()) throw new Error('The self-improvement request produced no changes.');
const names = execFileSync('git', ['diff', '--name-only'], { encoding: 'utf8' }).trim().split(String.fromCharCode(10)).filter(Boolean);
for (const name of names) if (!['index.html','main.js','commands.js','voice-utils.js','memory-utils.js','style.css'].includes(name)) throw new Error(`Protected file changed: ${name}`);
const stats = validateAddedLines(diff);
console.log(`Self-improvement policy passed: ${names.length} files, ${stats.addedLines} added lines.`);
