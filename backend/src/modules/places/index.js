// Places module wiring: Google client (Strategy) built from the server key; tests swap fetch and key.
import { config } from '../../config.js';
import { googlePlaces } from './google.js';
import { createPlacesService } from './places.service.js';

let key = config.googleMaps.serverKey;
let fetchFn = (...a) => fetch(...a);
let client = null;

export const setPlacesFetch = (fn) => { fetchFn = fn; client = null; };
export const setPlacesKey = (k) => { key = k; client = null; };
const getClient = () => {
  if (!key) return null;
  if (!client) client = googlePlaces({ key, fetch: (...a) => fetchFn(...a) });
  return client;
};

export const places = createPlacesService({ getClient });
