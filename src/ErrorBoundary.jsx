import { Component } from "react";

export default class ErrorBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (this.state.failed) {
      return (
        <main className="atlas-panel">
          <h1>gh-atlas を表示できませんでした</h1>
          <p role="alert">画面の表示中にエラーが発生しました。</p>
          <button type="button" onClick={() => location.reload()}>
            ページを再読み込み
          </button>
        </main>
      );
    }
    return this.props.children;
  }
}
