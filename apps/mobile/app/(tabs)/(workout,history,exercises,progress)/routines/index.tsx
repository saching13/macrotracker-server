import { Redirect } from 'expo-router';

/** The routines are on the Workout tab; this keeps old links working. */
export default function RoutinesRoute() {
  return <Redirect href="/" />;
}
