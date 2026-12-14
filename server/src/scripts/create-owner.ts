// Creates the first owner account. Run with: npm run create-owner
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { connectDb, disconnectDb } from '../config/db.js';
import { loadDatabaseUri } from '../config/env.js';
import { User } from '../models/User.js';
import { createUser } from '../services/users.js';
import { displayNameSchema, passwordSchema, usernameSchema } from '../utils/schemas.js';

let hidden = false;
const output = new Writable({
  write(chunk, _encoding, done) {
    if (!hidden) process.stdout.write(chunk);
    done();
  },
});

async function ask(question: string, secret = false): Promise<string> {
  const rl = createInterface({ input: process.stdin, output, terminal: true });
  const answer = rl.question(question);
  hidden = secret;
  const value = await answer;
  hidden = false;
  rl.close();
  if (secret) process.stdout.write('\n');
  return value;
}

await connectDb(loadDatabaseUri());
try {
  await User.init(); // make sure the unique username index exists
  if (await User.exists({ role: 'owner' })) {
    console.log('An owner account already exists. Add more users from the Staff screen.');
  } else {
    const username = usernameSchema.parse(process.env.OWNER_USERNAME ?? (await ask('Username: ')));
    const displayName = displayNameSchema.parse(
      process.env.OWNER_NAME ?? (await ask('Your name: ')),
    );
    const password = passwordSchema.parse(
      process.env.OWNER_PASSWORD ?? (await ask('Password (min 8 characters): ', true)),
    );
    await createUser({ username, displayName, password, role: 'owner' });
    console.log(`Owner account "${username}" created.`);
  }
} finally {
  await disconnectDb();
}
