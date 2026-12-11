import { Component, type ComponentType, type ReactNode } from "react";

interface BoundaryProps {
  fallback?: () => ReactNode;
  children: ReactNode;
}

interface BoundaryState {
  failed: boolean;
}

interface BoundaryInstance extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState;
}

interface BoundaryOptions {
  /** Return true to absorb the error and render `fallback`; false rethrows. */
  shouldCatch?: (error: unknown) => boolean;
  onCatch?: (error: unknown) => void;
}

/**
 * Creates a React error boundary without ES `class` syntax so legacy Hermes
 * (RN 0.81.5) compiles the bundle without transpiling classes.
 */
export function createErrorBoundary({ shouldCatch, onCatch }: BoundaryOptions): ComponentType<BoundaryProps> {
  function Boundary(this: BoundaryInstance, props: BoundaryProps, context?: unknown) {
    Component.call(this, props, context);
    this.state = { failed: false };
  }
  Boundary.prototype = Object.create(Component.prototype);
  Boundary.prototype.constructor = Boundary;
  Boundary.getDerivedStateFromError = function getDerivedStateFromError(error: unknown): BoundaryState {
    if (shouldCatch && !shouldCatch(error)) throw error;
    return { failed: true };
  };
  Boundary.prototype.componentDidCatch = function componentDidCatch(error: unknown) {
    if (shouldCatch && !shouldCatch(error)) return;
    onCatch?.(error);
  };
  Boundary.prototype.render = function render(this: BoundaryInstance): ReactNode {
    return this.state.failed ? (this.props.fallback ? this.props.fallback() : null) : this.props.children;
  };
  return Boundary as unknown as ComponentType<BoundaryProps>;
}
