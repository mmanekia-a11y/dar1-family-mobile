import PostHog from 'posthog-react-native';
import Config from 'react-native-config';

const apiKey = Config.POSTHOG_API_KEY;

export const posthog = new PostHog(
  apiKey || 'placeholder',
  {
    host: Config.POSTHOG_HOST || 'https://us.i.posthog.com',
    disabled: !apiKey,
    flushAt: 20,
    flushInterval: 30000,
  }
);
