import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import './index.css';

// Global error boundary to surface runtime errors on-screen
class EB extends React.Component {
  constructor(p){super(p);this.state={err:null};}
  static getDerivedStateFromError(err){return {err};}
  componentDidCatch(err,info){console.error('APP ERROR',err,info);}
  render(){
    if(this.state.err) return <div style={{background:'#1a0000',color:'#ff6b6b',padding:40,fontFamily:'monospace',whiteSpace:'pre-wrap'}}>
      RUNTIME ERROR: {String(this.state.err)}{'\n'}{this.state.err?.stack}
    </div>;
    return this.props.children;
  }
}
ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode><EB><App /></EB></React.StrictMode>
);
