import dotenv from 'dotenv';
import { createApp } from '../server/app.ts';

dotenv.config();

const app = createApp();

export default app;
