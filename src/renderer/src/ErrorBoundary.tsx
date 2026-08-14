import { Component, type ErrorInfo, type ReactNode } from 'react'

interface Props {
  children: ReactNode
}

interface State {
  error?: Error
}

class ErrorBoundary extends Component<Props, State> {
  state: State = {}

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Renderer error', error, info)
  }

  render(): ReactNode {
    if (!this.state.error) return this.props.children

    return (
      <main className="fatalState">
        <h1>Something went wrong</h1>
        <p>{this.state.error.message}</p>
        <button onClick={() => this.setState({ error: undefined })}>Return to editor</button>
      </main>
    )
  }
}

export default ErrorBoundary
