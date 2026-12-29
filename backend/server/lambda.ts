import serverless from 'serverless-http';
import { createApp } from '../../server';

const app = createApp();

export const handler = serverless(app, {
  binary: ['image/*', 'application/pdf', 'application/octet-stream', 'multipart/form-data'],
});
