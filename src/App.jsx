import {Routes,Route} from 'react-router-dom';
import Customer from './Customer.jsx';
import Staff from './Staff.jsx';
export default function App(){
 return <Routes>
  <Route path="/m/:slug/:table" element={<Customer/>}/>
  <Route path="/staff" element={<Staff/>}/>
  <Route path="*" element={<p className="pad">Escaneá el QR de tu mesa para pedir.</p>}/>
 </Routes>;
}
