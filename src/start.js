// Entry point for hosts that load the app through a wrapper (e.g. Hostinger / Passenger),
// where src/server.js is not the script Node was started with.
import { startServer } from './server.js';

startServer();
