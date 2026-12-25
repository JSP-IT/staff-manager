import type { FastifyInstance } from 'fastify';
import { access, currentUser, type AppContext } from '../http.ts';
import { EmployeeService } from '../services/employees.ts';
import { createEmployeeBody, employeeQuery, employmentBody, idParams, updateEmployeeBody } from '../validation.ts';

export function registerEmployeeRoutes(app: FastifyInstance, ctx: AppContext): void {
  const employees = new EmployeeService(ctx);
  const idOf = (params: unknown) => idParams.parse(params).id;

  app.get('/api/employees', access('employee'), async (req) => employees.list(currentUser(req), employeeQuery.parse(req.query)));

  app.get('/api/employees/:id', access('employee'), async (req) => employees.get(currentUser(req), idOf(req.params)));

  app.post('/api/employees', access('admin'), async (req, reply) => {
    const id = await employees.create(currentUser(req), createEmployeeBody.parse(req.body));
    return reply.status(201).send({ id });
  });

  // Open to everyone, because people change their own work phone. The policy decides field by field.
  app.patch('/api/employees/:id', access('employee'), async (req) => {
    const id = idOf(req.params);
    await employees.update(currentUser(req), id, updateEmployeeBody.parse(req.body));
    return employees.get(currentUser(req), id);
  });

  app.post('/api/employees/:id/archive', access('admin'), async (req, reply) => {
    await employees.archive(currentUser(req), idOf(req.params));
    return reply.status(204).send();
  });

  app.post('/api/employees/:id/restore', access('admin'), async (req, reply) => {
    await employees.restore(currentUser(req), idOf(req.params));
    return reply.status(204).send();
  });

  app.delete('/api/employees/:id', access('admin'), async (req, reply) => {
    await employees.remove(currentUser(req), idOf(req.params));
    return reply.status(204).send();
  });

  app.post('/api/employees/:id/employments', access('admin'), async (req, reply) => {
    const id = await employees.addEmployment(currentUser(req), idOf(req.params), employmentBody.parse(req.body));
    return reply.status(201).send({ id });
  });

  app.put('/api/employments/:id', access('admin'), async (req, reply) => {
    await employees.updateEmployment(currentUser(req), idOf(req.params), employmentBody.parse(req.body));
    return reply.status(204).send();
  });

  app.delete('/api/employments/:id', access('admin'), async (req, reply) => {
    await employees.removeEmployment(currentUser(req), idOf(req.params));
    return reply.status(204).send();
  });
}
