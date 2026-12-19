declare namespace chrome {
  namespace runtime {
    const id: string | undefined;
    function getURL(path: string): string;
    function sendMessage(message: unknown, callback?: (response: unknown) => void): void;
    const onMessage: {
      addListener(
        callback: (
          message: unknown,
          sender: unknown,
          sendResponse: (response?: unknown) => void,
        ) => boolean | void,
      ): void;
    };
  }

  namespace tabs {
    interface Tab {
      id?: number;
      url?: string;
    }
    function create(createProperties: { url: string }): Promise<Tab>;
    function update(updateProperties: { url: string }): Promise<Tab>;
  }

  namespace action {
    const onClicked: {
      addListener(callback: (tab: chrome.tabs.Tab) => void): void;
    };
  }

  namespace omnibox {
    const onInputEntered: {
      addListener(
        callback: (text: string, disposition: 'currentTab' | 'newForegroundTab' | 'newBackgroundTab') => void,
      ): void;
    };
  }
}
