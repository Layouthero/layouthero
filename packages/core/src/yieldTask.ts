/**
 * Ends the current task, so that input and painting run before the caller goes on. Not a timer: a browser holds
 * timers of a hidden tab back to one a second, and long chains of them to one a minute.
 */
export function yieldTask(): Promise<void> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      resolve();
    };
    channel.port2.postMessage(null);
  });
}
