// Remove the web authorization code before Expo Router reads the initial URL.
import './src/auth/webCallback';
import 'expo-router/entry';
