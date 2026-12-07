import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Lock, Mail, BookOpen, AlertCircle, Loader, Eye, EyeOff } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

const Login = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const navigate = useNavigate();
  const { login } = useAuth();

  const handleLogin = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      const data = await login(email, password);

      // Route based on userType
      if (data.user.userType === 'admin') {
        navigate('/admin/dashboard', { replace: true });
      } else if (data.user.userType === 'coordinator') {
        navigate('/', { replace: true });
      } else {
        // examiner or other types
        navigate('/', { replace: true });
      }
    } catch (err) {
      const rawMsg = err?.message || '';
      if (err?.status === 401 || /invalid credentials|session expired|unauthorized/i.test(rawMsg)) {
        setError(
          /attempt\(s\)/i.test(rawMsg)
            ? rawMsg.replace(/^Invalid credentials\.?/i, 'Email or password incorrect.')
            : 'Email or password incorrect.'
        );
      } else {
        setError(rawMsg || 'Connection error. Please check if the API is running.');
      }
      console.error('Login error:', err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-teal-600 to-teal-800 flex items-center justify-center p-4">
      <div className="max-w-md w-full bg-white rounded-xl shadow-2xl p-4 md:p-8">
        <div className="text-center mb-8">
          <div className="w-16 h-16 bg-gradient-to-br from-teal-600 to-teal-800 rounded-lg flex items-center justify-center mx-auto mb-4 shadow-lg">     
            <BookOpen className="text-white" size={32} />
          </div>
          <h1 className="text-3xl font-bold text-gray-900">OSM Portal</h1>
          <p className="text-gray-600 text-sm mt-2">On-Screen Marking System</p>
        </div>

        <form onSubmit={handleLogin} className="space-y-6">
          {error && (
            <div className="bg-red-50 border border-red-200 rounded-lg p-4 flex items-start gap-3">
              <AlertCircle className="text-red-600 flex-shrink-0 mt-0.5" size={20} />
              <p className="text-red-700 text-sm">{error}</p>
            </div>
          )}

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">Email Address</label>
            <div className="relative">
              <Mail className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={20} />
              <input
                type="email"
                required
                className="w-full pl-10 pr-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-teal-500 focus:border-teal-500 outline-none transition-all"
                placeholder="examiner@cbse.gov.in"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={loading}
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="block text-sm font-medium text-gray-700">Password</label>
              <span
                onClick={() => navigate('/forgot-password')}
                className="text-xs font-semibold text-teal-700 hover:text-teal-800 cursor-pointer transition-colors"
              >
                Forgot Password?
              </span>
            </div>
            <div className="relative">
              <Lock className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={20} />
              <input
                type={showPassword ? "text" : "password"}
                required
                className="w-full pl-10 pr-12 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-teal-500 focus:border-teal-500 outline-none transition-all"
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={loading}
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 transition-colors focus:outline-none"
                tabIndex={-1}
                aria-label={showPassword ? "Hide password" : "Show password"}
              >
                {showPassword ? <EyeOff size={20} /> : <Eye size={20} />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full bg-gradient-to-r from-teal-600 to-teal-700 hover:from-teal-700 hover:to-teal-800 disabled:from-gray-400 disabled:to-gray-500 text-white font-semibold py-2 rounded-md transition-all duration-200 shadow-lg flex items-center justify-center gap-2"
          >
            {loading ? (
              <>
                <Loader className="animate-spin" size={20} />
                Signing In...
              </>
            ) : (
              'Sign In'
            )}
          </button>
        </form>

        <div className="mt-6 pt-6 border-t border-gray-200 text-center">
          <p className="text-sm text-gray-600 mb-2">
            Are you a Student?{' '}
            <span
              onClick={() => navigate('/student-portal')}
              className="text-teal-700 hover:text-teal-800 font-semibold cursor-pointer transition-all hover:underline"
            >
              Access Student Portal
            </span>
          </p>
          <p className="text-sm text-gray-600 mb-2">
            Are you an Examiner?{' '}
            <span
              onClick={() => navigate('/register')}
              className="text-teal-700 hover:text-teal-800 font-semibold cursor-pointer transition-all hover:underline"
            >
              Register Here
            </span>
          </p>
        </div>
      </div>
    </div>
  );
};

export default Login;
